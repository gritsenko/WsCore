using System.Net.WebSockets;
using System.Threading.Channels;

namespace WsServer;

/// <summary>
/// The outgoing half of a WebSocket connection, shared by the main socket
/// (<see cref="WebSocketHandler"/>) and the games' live socket (<see cref="Games.Live.LiveSocket"/>).
/// One send loop awaits each SendAsync in turn (WebSocket forbids concurrent sends on a
/// socket), fed from two sources (audit §1.6):
///  * reliable messages go to a bounded FIFO that never drops. If a client falls so far
///    behind that it fills up, the connection is terminated (<c>onOverflow</c>) — the client
///    reconnects and resyncs, instead of silently losing a message and staying desynced.
///  * the unreliable latest state occupies a single "latest" slot: a newer one replaces an
///    unsent older one, so a slow client just skips stale frames.
/// Relative order is preserved: the slot remembers how many reliable messages had been
/// queued before it, and the sender delivers exactly those first. Thread-safe.
/// </summary>
public sealed class SocketSender
{
    private readonly WebSocket _socket;
    private readonly int _capacity;
    private readonly Action<int> _onOverflow;

    private readonly Channel<ArraySegment<byte>> _reliableQueue;
    // Wake-up signal for the send loop; capacity 1, extra signals coalesce.
    private readonly Channel<bool> _sendSignal =
        Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });
    private readonly Lock _sendLock = new();
    private long _reliableEnqueued;          // guarded by _sendLock
    private bool _hasLatest;                 // guarded by _sendLock
    private ArraySegment<byte> _latest;      // guarded by _sendLock
    private bool _latestIsKeyframe;          // guarded by _sendLock
    private long _latestAfterReliable;       // guarded by _sendLock: reliable count when _latest was queued
    private long _reliableSent;              // send loop only
    private volatile bool _closed;
    private int _overflowed;

    /// <param name="onOverflow">Called once, with the capacity, when the reliable queue is full:
    /// the owner logs and terminates the connection.</param>
    public SocketSender(WebSocket socket, int capacity, Action<int> onOverflow)
    {
        _socket = socket;
        _capacity = Math.Max(1, capacity);
        _onOverflow = onOverflow;
        _reliableQueue = Channel.CreateBounded<ArraySegment<byte>>(new BoundedChannelOptions(_capacity)
        {
            FullMode = BoundedChannelFullMode.Wait, // TryWrite fails when full -> we terminate
            SingleReader = true,
            SingleWriter = false,
        });
    }

    /// <summary>No more messages are taken (the connection is closing).</summary>
    public void Complete()
    {
        _closed = true;
        _reliableQueue.Writer.TryComplete();
    }

    /// <summary>Queues a reliable message. Never dropped: on overflow the connection is terminated.</summary>
    public void Send(ArraySegment<byte> messageData)
    {
        bool queued;
        lock (_sendLock)
        {
            queued = _reliableQueue.Writer.TryWrite(messageData);
            if (queued)
                _reliableEnqueued++;
        }

        if (queued)
        {
            _sendSignal.Writer.TryWrite(true);
            return;
        }

        if (_closed)
            return; // connection already shutting down; nothing to deliver to

        // Queue full: dropping a reliable message would desync the client permanently, so
        // disconnect it instead (it reconnects and gets everything again).
        if (Interlocked.Exchange(ref _overflowed, 1) == 0)
            _onOverflow(_capacity);
    }

    /// <summary>
    /// Queues an unreliable "latest state" message, replacing any unsent older one — except
    /// that a pending keyframe is only replaced by a newer keyframe (a non-keyframe arriving
    /// while a keyframe is pending is dropped).
    /// </summary>
    public void SendLatest(ArraySegment<byte> messageData, bool keyframe = false)
    {
        lock (_sendLock)
        {
            if (_closed)
                return;
            if (_hasLatest && _latestIsKeyframe && !keyframe)
                return; // keep the pending keyframe; it is already scheduled to go out
            _latest = messageData;
            _latestIsKeyframe = keyframe;
            _latestAfterReliable = _reliableEnqueued;
            _hasLatest = true;
        }
        _sendSignal.Writer.TryWrite(true);
    }

    // Picks the next frame to send: the latest snapshot once every reliable message queued
    // before it has gone out, otherwise the next reliable message.
    private bool TryTakeNext(out ArraySegment<byte> segment)
    {
        lock (_sendLock)
        {
            if (_hasLatest && _reliableSent >= _latestAfterReliable)
            {
                segment = _latest;
                _latest = default;
                _latestIsKeyframe = false;
                _hasLatest = false;
                return true;
            }
        }

        if (_reliableQueue.Reader.TryRead(out segment))
        {
            _reliableSent++;
            return true;
        }

        // A pending snapshot always becomes eligible: every reliable message counted
        // before it was written to the queue under the same lock, so it is readable
        // (even after the queue is completed).
        return false;
    }

    /// <summary>
    /// The send loop; runs until <paramref name="ct"/> is cancelled or the socket fails.
    /// Exceptions other than a cancelled / dead socket are rethrown for the owner to log.
    /// </summary>
    public async Task RunAsync(CancellationToken ct)
    {
        try
        {
            while (!ct.IsCancellationRequested)
            {
                if (TryTakeNext(out var segment))
                {
                    await _socket.SendAsync(segment, WebSocketMessageType.Binary, true, ct);
                    continue;
                }
                await _sendSignal.Reader.ReadAsync(ct);
            }
        }
        catch (OperationCanceledException)
        {
            // Connection is shutting down.
        }
        catch (WebSocketException)
        {
            // Client went away mid-send (abrupt close/abort); the receive loop handles
            // teardown. This is a normal disconnect, not worth a warning.
        }
    }
}

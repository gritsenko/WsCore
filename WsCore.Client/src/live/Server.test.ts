import { describe, expect, it } from 'vitest';
import { liveServerUrl } from './Server';

describe('liveServerUrl', () => {
  const none = new URLSearchParams();
  it('takes ?server= as it is', () => {
    const query = new URLSearchParams({ server: 'ws://x:1/live/other' });
    expect(liveServerUrl('voxel-mechs', query, 'wss://built', false)).toBe('ws://x:1/live/other');
  });
  it('adds the game to a built server unless the address names one', () => {
    expect(liveServerUrl('voxel-mechs', none, 'wss://a.b/', false)).toBe(
      'wss://a.b/live/voxel-mechs'
    );
    expect(liveServerUrl('voxel-mechs', none, 'ws://a:5/live/other', false)).toBe(
      'ws://a:5/live/other'
    );
  });
  it('falls back to this machine in dev and production otherwise', () => {
    expect(liveServerUrl('voxel-mechs', none, '', true, 'box')).toBe(
      'ws://box:5000/live/voxel-mechs'
    );
    expect(liveServerUrl('voxel-mechs', none, '', false)).toBe(
      'wss://tox.gritsenko.biz/live/voxel-mechs'
    );
  });
});

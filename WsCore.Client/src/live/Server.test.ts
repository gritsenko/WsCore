import { describe, expect, it } from 'vitest';
import { liveServerUrl } from './Server';

describe('liveServerUrl', () => {
  const none = new URLSearchParams();
  it('takes ?server= as it is', () => {
    const query = new URLSearchParams({ server: 'ws://x:1/live/other' });
    expect(liveServerUrl('voxel-city', query, 'wss://built', false)).toBe('ws://x:1/live/other');
  });
  it('adds the game to a built server unless the address names one', () => {
    expect(liveServerUrl('voxel-city', none, 'wss://a.b/', false)).toBe(
      'wss://a.b/live/voxel-city'
    );
    expect(liveServerUrl('voxel-city', none, 'ws://a:5/live/voxel-mechs', false)).toBe(
      'ws://a:5/live/voxel-mechs'
    );
  });
  it('falls back to this machine in dev and production otherwise', () => {
    expect(liveServerUrl('voxel-city', none, '', true, 'box')).toBe(
      'ws://box:5000/live/voxel-city'
    );
    expect(liveServerUrl('voxel-city', none, '', false)).toBe(
      'wss://tox.gritsenko.biz/live/voxel-city'
    );
  });
});

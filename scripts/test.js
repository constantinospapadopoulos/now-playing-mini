// Self-check for media.ps1: every command must get back exactly one JSON line of the expected shape.
// Works whether or not Spotify is open. Run with: npm test
const assert = require('assert');
const { execFileSync } = require('child_process');

const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', require('path').join(__dirname, '..', 'src', 'media.ps1')], {
  input: 'state\nstate\nvolume\n', encoding: 'utf8',
});
const replies = out.trim().split(/\r?\n/).map((line) => JSON.parse(line));
assert.strictEqual(replies.length, 3, 'one reply per command');

// Volume: a whole number 0-100, or null when Spotify has no sound session yet. Read only, so the test never changes it.
const isVolume = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 100);
assert.ok(isVolume(replies[2].volume), `volume should be 0-100 or null, got ${JSON.stringify(replies[2])}`);
assert.ok(isVolume(replies[0].volume), 'state includes the volume');
console.log(`Spotify volume: ${replies[2].volume === null ? 'no sound session yet' : replies[2].volume}`);

const s = replies[0];
if (s.noSpotify) console.log('Spotify not open (open it and play a song to test more)');
else if (s.nothing) console.log('Spotify open, nothing playing');
else {
  assert.ok(!s.error, s.error);
  assert.strictEqual(typeof s.title, 'string');
  assert.strictEqual(typeof s.isPlaying, 'boolean');
  assert.ok(s.progressMs >= 0 && s.progressMs <= s.durationMs + 2000, 'progress within song');
  if (s.art) {
    const png = Buffer.from(s.art.split(',')[1], 'base64'); // PNG header holds width/height at bytes 16 and 20
    assert.strictEqual(png.readUInt32BE(16), png.readUInt32BE(20), 'cover should be cropped to a square');
  }
  console.log(`Now playing: ${s.title} by ${s.artist} (${s.durationMs ? 'has' : 'NO'} song length, ${s.art ? 'has' : 'no'} cover art)`);
}
console.log('media helper OK');

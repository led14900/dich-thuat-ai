#!/usr/bin/env node
/**
 * yt-dlp giả cho test (YTDLP_BIN=test/fake-yt-dlp.js), không gọi YouTube thật.
 *   -J                → thông tin video (FAKE_YT_DURATION giây, FAKE_YT_SUBS=1 thì có phụ đề "en" do người làm)
 *   --write-subs      → ghi phụ đề json3
 *   -f …              → tạo âm thanh m4a (hoặc mp4 có hình khi có --merge-output-format) bằng ffmpeg
 * Video id bắt đầu bằng "private" → lỗi như video riêng tư.
 */
const fs = require('fs');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const url = args.at(-1);
const id = (url.match(/v=([\w-]{11})/) || [])[1] || '';
const dur = Number(process.env.FAKE_YT_DURATION) || 25;
const out = (i => (i >= 0 ? args[i + 1] : null))(args.indexOf('-o'));

if (id.startsWith('private')) {
  process.stderr.write(`ERROR: [youtube] ${id}: Private video. Sign in if you've been granted access to this video\n`);
  process.exit(1);
}
if (args.includes('-J')) {
  const subs = process.env.FAKE_YT_SUBS === '1' ? { en: [{ ext: 'json3' }, { ext: 'vtt' }] } : {};
  process.stdout.write(JSON.stringify({ id, title: 'Video thử', duration: dur, language: 'en', subtitles: subs,
    automatic_captions: { en: [{ ext: 'json3' }] }, live_status: 'not_live' }));
  process.exit(0);
}
if (args.includes('--write-subs')) {
  const events = [];
  for (let t = 0, k = 1; t + 2.5 <= dur; t += 3, k++) events.push({ tStartMs: t * 1000, dDurationMs: 2500, segs: [{ utf8: `Hello caption ${k}.` }] });
  fs.writeFileSync(out.replace('%(ext)s', 'en.json3'), JSON.stringify({ events }));
  process.exit(0);
}
if (args.includes('-f')) {
  const video = args.includes('--merge-output-format');
  const file = out.replace('%(ext)s', video ? 'mp4' : 'm4a');
  const inputs = video
    ? ['-f', 'lavfi', '-i', `testsrc=size=160x120:rate=10:duration=${dur}`, '-f', 'lavfi', '-i', `sine=f=300:d=${dur}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']
    : ['-f', 'lavfi', '-i', `sine=f=300:d=${dur}`, '-c:a', 'aac'];
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...inputs, file]);
  process.exit(0);
}
process.stderr.write('fake yt-dlp: không hiểu tham số\n');
process.exit(2);

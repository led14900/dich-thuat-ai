#!/usr/bin/env node
/**
 * Demucs giả cho test: nhận đúng tham số worker gửi (--two-stems=vocals -n <model> -o <thư mục> --filename {stem}.{ext}
 * … <file vào>), ghi <thư mục>/<model>/vocals.wav (chính file vào) và no_vocals.wav (file vào nhỏ tiếng) bằng ffmpeg.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const input = args[args.length - 1];
const model = val('-n') || 'htdemucs';
const out = path.join(val('-o') || 'separated', model);
if (!args.includes('--two-stems=vocals') || !fs.existsSync(input)) { console.error('fake-demucs: sai tham số'); process.exit(2); }
if (process.env.FAKE_DEMUCS_LOG) fs.appendFileSync(process.env.FAKE_DEMUCS_LOG, `${process.env.OMP_NUM_THREADS || ''}\n`);
fs.mkdirSync(out, { recursive: true });
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', input, path.join(out, 'vocals.wav')]);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', input, '-af', 'volume=0.3', path.join(out, 'no_vocals.wav')]);

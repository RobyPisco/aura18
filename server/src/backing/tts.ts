import { tk, type Lang } from '@aura18/shared';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { decodeWav, resample } from './wav.js';
import { OUTPUT_RATE } from './mixdown.js';

/** Turns announcement text into audio (48 kHz mono) */
export interface SpeechEngine {
  render(text: string, lang?: Lang): Promise<Float32Array>;
}

/**
 * Windows' own voices (System.Speech), Italian when installed ("Elsa"/"Cosimo").
 * Each text is synthesized once and kept as a WAV in the cache folder.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name.StartsWith($env:AURA_TTS_LANG + '-') } | Select-Object -First 1
if (-not $v) { exit 3 }
$s.SelectVoice($v.VoiceInfo.Name)
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile($env:AURA_TTS_OUT, $fmt)
$s.Speak($env:AURA_TTS_TEXT)
$s.Dispose()
`;

export class WindowsSpeech implements SpeechEngine {
  private memory = new Map<string, Float32Array>();

  constructor(private readonly cacheDir: string) {}

  public async render(text: string, lang: Lang = 'it'): Promise<Float32Array> {
    const key = crypto.createHash('sha1').update(`v2|${lang}|${text}`).digest('hex');
    const hit = this.memory.get(key);
    if (hit) return hit;
    const file = path.join(this.cacheDir, `${key}.wav`);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const tmp = `${file}.tmp`;
      await new Promise<void>((resolve, reject) => {
        // The text travels in an environment variable: never part of the command itself
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
          { env: { ...process.env, AURA_TTS_TEXT: text, AURA_TTS_OUT: tmp, AURA_TTS_LANG: lang }, windowsHide: true, timeout: 20000 },
          (err) =>
            err
              ? reject(new Error((err as { code?: number }).code === 3 ? tk('Su questo computer manca la voce di Windows per questa lingua (Impostazioni > Ora e lingua > Voce)') : tk('La voce di Windows non ha risposto')))
              : resolve(),
        );
      });
      fs.renameSync(tmp, file);
    }
    const audio = resample(decodeWav(fs.readFileSync(file)), OUTPUT_RATE);
    this.memory.set(key, audio);
    return audio;
  }
}

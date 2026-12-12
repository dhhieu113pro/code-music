use dem_dong::{begin, event, rendered_loop};
use std::{
    env, fs, io,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};

const RATE: u32 = 44_100;
const HELP: &str = "Beat Lab — native Rust house remix CLI

Usage:
  dem-dong demo --out demo.wav [--bpm 120] [--bars 8] [--root A]
  dem-dong remix --input track.wav --bpm 120 --out remix.wav
  dem-dong remix --youtube URL --bpm 120 --out remix.wav

Options:
  --start SECONDS  Source offset at the first downbeat (default: 0)
  --bpm BPM        Track tempo as a whole number, 60–180
  --bars N         Maximum bars of 4/4 (default: 8, range: 1–64)
  --root NOTE      Bass root, e.g. A, F#, Bb (default: A)
  --out PATH       Output stereo 44.1 kHz WAV; never overwrites a file

Remix needs FFmpeg on PATH; --youtube also needs yt-dlp on PATH.
Use only inputs you own or have permission to remix.
No automatic beat detection, time stretching, or stem separation.
";
type Result<T> = std::result::Result<T, String>;

struct Options {
    source: Option<Source>,
    bpm: u32,
    bars: u32,
    root: u32,
    start: f64,
    out: PathBuf,
}
enum Source {
    File(PathBuf),
    Youtube(String),
}

fn pitch(s: &str) -> Result<u32> {
    let mut chars = s.chars();
    let base: i32 = match chars.next().map(|c| c.to_ascii_uppercase()) {
        Some('C') => 0,
        Some('D') => 2,
        Some('E') => 4,
        Some('F') => 5,
        Some('G') => 7,
        Some('A') => 9,
        Some('B') => 11,
        _ => return Err("root must be a note such as A, F# or Bb".into()),
    };
    let accidental = match (chars.next(), chars.next()) {
        (None, None) => 0,
        (Some('#'), None) => 1,
        (Some('b'), None) => -1,
        _ => return Err("root must be a note such as A, F# or Bb".into()),
    };
    Ok(36 + (base + accidental).rem_euclid(12) as u32)
}

fn youtube_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let Some((host, path)) = rest.split_once('/') else {
        return false;
    };
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    match host {
        "youtube.com" | "www.youtube.com" | "m.youtube.com" => {
            path.starts_with("watch?v=") || path.starts_with("shorts/") || path.starts_with("live/")
        }
        "youtu.be" => !path.is_empty() && !path.starts_with('?'),
        _ => false,
    }
}

fn parse(mut args: impl Iterator<Item = String>) -> Result<Option<Options>> {
    let Some(mode) = args.next() else {
        return Ok(None);
    };
    if mode == "--help" || mode == "-h" {
        return Ok(None);
    }
    if mode != "demo" && mode != "remix" {
        return Err("expected demo or remix; see --help".into());
    }

    let (mut source, mut bpm, mut bars, mut root, mut start, mut out) =
        (None, None, 8, 45, 0.0, None);
    let mut seen = std::collections::HashSet::new();
    while let Some(flag) = args.next() {
        if flag == "--help" || flag == "-h" {
            return Ok(None);
        }
        if !seen.insert(flag.clone()) {
            return Err(format!("duplicate option: {flag}"));
        }
        let value = args.next().ok_or_else(|| format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--input" | "--youtube" => {
                if source.is_some() {
                    return Err("use either --input or --youtube, not both".into());
                }
                source = Some(if flag == "--input" {
                    Source::File(value.into())
                } else {
                    if !youtube_url(&value) {
                        return Err("use an HTTPS YouTube video URL (not a playlist)".into());
                    }
                    Source::Youtube(value)
                });
            }
            "--out" => out = Some(PathBuf::from(value)),
            "--bpm" => bpm = Some(value.parse::<u32>().map_err(|_| "BPM must be an integer")?),
            "--bars" => bars = value.parse().map_err(|_| "bars must be an integer")?,
            "--root" => root = pitch(&value)?,
            "--start" => {
                start = value
                    .parse::<f64>()
                    .map_err(|_| "start must be in seconds")?
            }
            _ => return Err(format!("unknown option: {flag}")),
        }
    }
    if mode == "remix" && source.is_none() {
        return Err("remix needs --input or --youtube".into());
    }
    if mode == "demo" && (source.is_some() || seen.contains("--start")) {
        return Err("demo synthesizes its own music; use remix for an input track".into());
    }
    let bpm = match bpm {
        Some(bpm) => bpm,
        None if mode == "demo" => 120,
        None => return Err("set --bpm to your source track’s tempo".into()),
    };
    if !(60..=180).contains(&bpm) || !(1..=64).contains(&bars) || !start.is_finite() || start < 0.0
    {
        return Err("expected BPM 60–180, bars 1–64 and nonnegative start seconds".into());
    }
    let out = out.ok_or("set --out to a new .wav file")?;
    if !out
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("wav"))
    {
        return Err("--out must end in .wav".into());
    }
    Ok(Some(Options {
        source,
        bpm,
        bars,
        root,
        start,
        out,
    }))
}

struct Temp(PathBuf);
impl Temp {
    fn new() -> io::Result<Self> {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let p = env::temp_dir().join(format!("dem-dong-{}-{n}", std::process::id()));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&p)?;
        fs::canonicalize(&p).map(Self)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn download(url: &str, path: &Path) -> Result<()> {
    let mut command = Command::new("yt-dlp");
    let s = command
        .args([
            "--ignore-config",
            "--no-playlist",
            "--no-progress",
            "-f",
            "bestaudio/best",
            "-o",
        ])
        .arg(path)
        .args(["--", url])
        .stdin(Stdio::null())
        .status()
        .map_err(|e| format!("could not run yt-dlp (install it on PATH): {e}"))?;
    if !s.success() || !path.is_file() {
        return Err(format!(
            "yt-dlp did not finish downloading one audio file ({s})"
        ));
    }
    Ok(())
}

fn decode(path: &Path, start: f64, seconds: f64) -> Result<Vec<f32>> {
    let path = path
        .canonicalize()
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if !path.is_file() {
        return Err("input must be a regular media file".into());
    }
    let o = Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            &format!("{start:.6}"),
            "-i",
        ])
        .arg(path)
        .args([
            "-map",
            "0:a:0",
            "-t",
            &format!("{seconds:.6}"),
            "-ac",
            "2",
            "-ar",
            "44100",
            "-f",
            "f32le",
            "pipe:1",
        ])
        .output()
        .map_err(|e| format!("could not run FFmpeg (install it on PATH): {e}"))?;
    if !o.status.success() {
        return Err(format!(
            "FFmpeg could not decode audio: {}",
            String::from_utf8_lossy(&o.stderr).trim()
        ));
    }
    if o.stdout.is_empty() || o.stdout.len() % 8 != 0 {
        return Err("no audio at the requested start time".into());
    }
    Ok(o.stdout
        .chunks_exact(4)
        .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
        .collect())
}

fn house(bpm: u32, root: u32, solo: bool) -> Vec<f32> {
    let length = begin(bpm);
    let hit = |kind, note, beat: f64, gain, pan| {
        let pos = (beat * f64::from(RATE) * 60.0 / f64::from(bpm)).round() as usize;
        event(kind, note, pos % length, gain, pan)
    };
    for beat in 0..16 {
        let t = f64::from(beat);
        hit(0, 0, t, 0.68, 0.0);
        if beat % 2 == 1 {
            hit(1, 0, t, 0.29, 0.12);
        }
        hit(
            2,
            0,
            t + 0.5,
            0.17,
            if beat % 2 == 0 { -0.28 } else { 0.28 },
        );
        if beat % 4 == 3 {
            hit(2, 0, t + 0.75, 0.08, 0.32);
        }
        hit(
            3,
            root + if beat % 4 == 3 { 12 } else { 0 },
            t + 0.375,
            0.44,
            0.0,
        );
        if solo && beat % 2 == 0 {
            hit(
                4,
                root + 24 + [0, 3, 7, 10][beat as usize / 4],
                t + 0.75,
                0.22,
                -0.22,
            );
        }
    }
    rendered_loop()
}

fn mix(opt: &Options, source: Option<&[f32]>) -> Vec<f32> {
    let beat_frames = 60.0 * f64::from(RATE) / f64::from(opt.bpm);
    let max_frames = (beat_frames * 4.0 * f64::from(opt.bars)).round() as usize;
    let frames = source.map_or(max_frames, |s| max_frames.min(s.len() / 2));
    let backing = house(opt.bpm, opt.root, source.is_none());
    let mut out = Vec::with_capacity(frames * 2);
    let fade_frames = (frames / 2).min(441).max(1);
    for frame in 0..frames {
        let phase = (frame as f64 / beat_frames).fract();
        let duck = 1.0 - 0.32 * (-9.0 * phase).exp() as f32;
        let fade = (frame.min(frames - 1 - frame) as f32 / fade_frames as f32).min(1.0);
        for ch in 0..2 {
            let i = frame * 2 + ch;
            let bed = backing[i % backing.len()];
            let v = if let Some(s) = source {
                let v = if s[i].is_finite() {
                    s[i].clamp(-1.0, 1.0)
                } else {
                    0.0
                };
                bed * 0.85 + v * duck * 0.88
            } else {
                bed
            };
            out.push(v.tanh() * 0.94 * fade);
        }
    }
    out
}

fn wav(samples: &[f32], mut out: impl Write) -> io::Result<()> {
    let bytes = (samples.len() * 2) as u32;
    out.write_all(b"RIFF")?;
    out.write_all(&(bytes + 36).to_le_bytes())?;
    out.write_all(b"WAVEfmt ")?;
    out.write_all(&16u32.to_le_bytes())?;
    out.write_all(&1u16.to_le_bytes())?;
    out.write_all(&2u16.to_le_bytes())?;
    out.write_all(&RATE.to_le_bytes())?;
    out.write_all(&(RATE * 4).to_le_bytes())?;
    out.write_all(&4u16.to_le_bytes())?;
    out.write_all(&16u16.to_le_bytes())?;
    out.write_all(b"data")?;
    out.write_all(&bytes.to_le_bytes())?;
    for sample in samples {
        out.write_all(&((sample * 32767.0).round() as i16).to_le_bytes())?;
    }
    Ok(())
}

fn run(opt: Options) -> Result<()> {
    if opt.out.symlink_metadata().is_ok() {
        return Err(format!("output already exists: {}", opt.out.display()));
    }
    let seconds = f64::from(opt.bars) * 240.0 / f64::from(opt.bpm);
    let input = match &opt.source {
        None => None,
        Some(Source::File(p)) => Some(decode(p, opt.start, seconds)?),
        Some(Source::Youtube(url)) => {
            let temp =
                Temp::new().map_err(|e| format!("cannot create temporary media directory: {e}"))?;
            // A fixed final filename keeps this independent from the downloaded media title.
            let path = temp.0.join("source.audio");
            download(url, &path)?;
            Some(decode(&path, opt.start, seconds)?)
        }
    };
    let result = mix(&opt, input.as_deref());
    let file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&opt.out)
        .map_err(|e| format!("cannot create {}: {e}", opt.out.display()))?;
    let mut output = BufWriter::new(file);
    if let Err(e) = wav(&result, &mut output).and_then(|_| output.flush()) {
        drop(output);
        let _ = fs::remove_file(&opt.out);
        return Err(format!("could not write WAV: {e}"));
    }
    println!(
        "Wrote {:.2} s of stereo audio to {}",
        result.len() as f64 / 2.0 / f64::from(RATE),
        opt.out.display()
    );
    Ok(())
}

fn main() {
    match parse(env::args().skip(1)).and_then(|o| match o {
        Some(o) => run(o),
        None => {
            print!("{HELP}");
            Ok(())
        }
    }) {
        Ok(()) => {}
        Err(e) => {
            eprintln!("dem-dong: {e}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_inputs() {
        assert!(youtube_url("https://www.youtube.com/watch?v=test"));
        assert!(youtube_url("https://youtu.be/test"));
        assert!(!youtube_url(
            "https://www.youtube.com.example.org/watch?v=test"
        ));
        assert!(!youtube_url("https://www.youtube.com/playlist?list=test"));
        assert_eq!(pitch("Bb").unwrap(), 46);
        assert!(parse(
            "remix --input a.wav --out b.wav"
                .split_whitespace()
                .map(str::to_owned)
        )
        .is_err());
    }
    #[test]
    fn renders_stereo_wav() {
        let opt = parse(
            "demo --bars 1 --out x.wav"
                .split_whitespace()
                .map(str::to_owned),
        )
        .unwrap()
        .unwrap();
        let audio = mix(&opt, None);
        assert_eq!(audio.len(), 176400);
        assert!(audio.iter().any(|x| x.abs() > 0.05));
        assert!(audio.iter().all(|x| x.is_finite() && x.abs() < 0.95));
        let mut file = vec![];
        wav(&audio, &mut file).unwrap();
        assert_eq!(&file[0..4], b"RIFF");
        assert_eq!(&file[8..12], b"WAVE");
        assert_eq!(file.len(), 44 + audio.len() * 2);
    }
}

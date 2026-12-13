# Đêm Đông · Rust Beat Lab

Open the included **dist/index.html** in a desktop browser, or put it on any static host. No network requests or external samples are needed once the file is available. Drop a local audio file or browse to select one, then use Play, seek, or Download audio. The spectrum responds to both file playback and the generated beat. To try the score editor, tap its Play button, then change the first `C6` to `A5` and press **Update loop**. Export WAV saves the current score as 16-bit stereo PCM, 44.1 kHz. Edits are temporary until you copy the score elsewhere.

- Rust (`src/lib.rs`) synthesizes percussion, bass, and bells and mixes PCM. This loop uses the original four-bar bass and bell score with new deterministic percussion noise and different mixing; it isn't the original Python render.
- Plain JavaScript parses the score, hands events to WASM, and plays the returned samples through Web Audio. It renders a whole loop on Play/Update, not in an AudioWorklet. Update restarts at bar one.
- No third-party runtime dependencies. Rebuild with Rust, `rustup target add wasm32-unknown-unknown`, and `python3 build.py`. Run the native unit test with `cargo test`.

## Native remix CLI

`cargo build --release` builds `target/release/dem-dong` (`dem-dong.exe` on Windows).
There are no Rust dependencies beyond the standard library. Install **FFmpeg**
on PATH for source tracks and **yt-dlp** on PATH for authorized YouTube downloads.

```sh
cargo run --release -- demo --out demo.wav
cargo run --release -- remix --input track.wav --bpm 124 --start 4.25 --root A --out remix.wav
cargo run --release -- remix --youtube "https://youtu.be/VIDEO_ID" --bpm 124 --root A --out remix.wav
```

Set `--start` to a downbeat in the source; `--bpm` should match its tempo,
and `--root` sets the new bass note. The house arrangement adds a four-on-the-floor
kick, claps, offbeat hats and synth bass, then gently lowers the source at each kick.
Default output is up to eight bars; change this with `--bars`. The tool does not
detect tempo or key, time-stretch the song, or separate stems. Output is
16-bit stereo 44.1 kHz WAV. Existing outputs are never overwritten. Only remix
audio you're authorized to download and use. The browser build still works:
rebuild it with `python3 build.py`.
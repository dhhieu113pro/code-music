use std::{cell::RefCell, f32::consts::TAU};

const RATE: f32 = 44_100.0;
thread_local! {
    static MIX: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn begin(bpm: u32) -> usize {
    if !(60..=180).contains(&bpm) { return 0; }
    let n = (RATE * 960.0 / bpm as f32).round() as usize;
    MIX.with(|mix| {
        let mut mix = mix.borrow_mut();
        mix.resize(n * 2, 0.0);
        mix.fill(0.0);
    });
    n
}

#[no_mangle]
pub extern "C" fn event(voice: u32, midi: u32, frame: usize, gain: f32, pan: f32) {
    if voice > 4 || midi > 127 || !gain.is_finite() || !pan.is_finite() { return; }
    MIX.with(|mix| {
        let mut mix = mix.borrow_mut();
        let n = mix.len() / 2;
        if n == 0 || frame >= n { return; }
        let phase = TAU * 440.0 * 2_f32.powf((midi as f32 - 69.0) / 12.0);
        let len = (RATE * [0.36, 0.21, 0.10, 0.42, 1.15][voice as usize]) as usize;
        let pan = pan.clamp(-1.0, 1.0);
        let l = ((1.0 - pan) * 0.5).sqrt() * gain.clamp(0.0, 1.0);
        let r = ((1.0 + pan) * 0.5).sqrt() * gain.clamp(0.0, 1.0);
        let mut rng = ((frame as u32).wrapping_mul(7919) ^ (voice << 16)) | 1;
        let mut prior = 0.0;
        for i in 0..len {
            let t = i as f32 / RATE;
            let p = phase * t;
            let noise = if matches!(voice, 1 | 2) {
                rng ^= rng << 13;
                rng ^= rng >> 17;
                rng ^= rng << 5;
                let raw = rng as f32 / u32::MAX as f32 * 2.0 - 1.0;
                let hp = (raw - prior) * 1.4;
                prior = raw;
                hp.tanh()
            } else { 0.0 };
            let v = match voice {
                0 => (TAU * (51.0*t + 1.1*(1.0-(-t/0.022).exp()))).sin()
                    * (-13.0*t).exp() * (t*760.0).min(1.0),
                1 => noise*(-17.0*t).exp()*(t*265.0).min(1.0)
                    + 0.23*(TAU*168.0*t).sin()*(-29.0*t).exp(),
                2 => noise*(-43.0*t).exp()*(t*800.0).min(1.0),
                3 => (p.sin()+0.28*(2.0*p).sin()+0.11*(3.0*p).sin())
                    *(t*100.0).min(1.0)*(-6.0*t).exp(),
                _ => (p.sin()*(-3.3*t).exp()+0.35*(2.0*p).sin()*(-6.0*t).exp()
                    +0.18*(3.013*p).sin()*(-9.0*t).exp())*(t*240.0).min(1.0),
            };
            let end = ((len-i) as f32 / 200.0).min(1.0);
            let j = 2 * ((frame + i) % n);
            mix[j] += v * end * l;
            mix[j+1] += v * end * r;
        }
    });
}

#[no_mangle]
pub extern "C" fn finish() -> *const f32 {
    MIX.with(|mix| {
        let mut mix = mix.borrow_mut();
        for v in mix.iter_mut() { *v = (*v).tanh() * 0.90; }
        mix.as_ptr()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn capture(note: u32) -> Vec<f32> {
        assert_eq!(begin(112), 378_000);
        event(4, note, 9000, 0.22, 0.3);
        finish();
        MIX.with(|mix| mix.borrow().clone())
    }
    #[test]
    fn edit_changes_bounded_samples() {
        let a = capture(84);
        let b = capture(81);
        assert_ne!(a, b);
        assert_eq!(a, capture(84));
        assert!(a.iter().all(|x| x.is_finite() && x.abs() <= 0.9));
        assert!(a.iter().any(|x| x.abs() > 0.01));
        assert_eq!(begin(181), 0);
    }
}

/// Copies the finalized loop for native callers. The browser uses `finish`
/// directly to read from WebAssembly memory instead.
pub fn rendered_loop() -> Vec<f32> {
    finish();
    MIX.with(|mix| mix.borrow().clone())
}

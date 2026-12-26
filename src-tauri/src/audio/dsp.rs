use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EqBandConfig {
    /// "peaking" | "lowshelf" | "highshelf"
    pub filter_type: String,
    /// Center/corner frequency in Hz (20..20000)
    pub freq_hz: f32,
    /// Gain in dB (-12..+12)
    pub gain_db: f32,
    /// Quality factor Q (0.3..10.0)
    pub q: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DspConfig {
    /// Master EQ switch (OFF by default — user must enable manually)
    pub eq_enabled: bool,
    /// "8band" | "graphic" | "parametric"
    pub eq_mode: String,
    /// Preamp gain in dB (-12..+6)
    pub preamp_db: f32,
    /// Active EQ bands (used when eq_enabled == true)
    pub eq_bands: Vec<EqBandConfig>,

    /// Tape-style varispeed switch (OFF by default — user must enable manually)
    pub varispeed_enabled: bool,
    /// Varispeed playback ratio (0.50..1.50; pitch shifts naturally with speed)
    pub varispeed: f32,

    /// Stereo reverb switch (OFF by default — user must enable manually)
    pub reverb_enabled: bool,
    /// "room" | "hall" | "plate" | "cathedral" | "lofi_tape" | "spring"
    pub reverb_preset: String,
    /// Wet/dry mix (0.0..1.0)
    pub reverb_mix: f32,
    /// Decay / room size (0.0..1.0)
    pub reverb_decay: f32,
    /// High-frequency damping (0.0..1.0)
    pub reverb_damping: f32,

    /// Equal-power crossfade duration in seconds (0.0 = OFF by default, max 12.0s)
    #[serde(default)]
    pub crossfade_sec: f32,
}

impl Default for DspConfig {
    fn default() -> Self {
        Self {
            eq_enabled: false,
            eq_mode: "8band".to_string(),
            preamp_db: 0.0,
            eq_bands: default_8band_eq(),
            varispeed_enabled: false,
            varispeed: 1.0,
            reverb_enabled: false,
            reverb_preset: "hall".to_string(),
            reverb_mix: 0.28,
            reverb_decay: 0.65,
            reverb_damping: 0.45,
            crossfade_sec: 0.0,
        }
    }
}

pub fn default_8band_eq() -> Vec<EqBandConfig> {
    [60.0, 170.0, 310.0, 600.0, 1000.0, 3000.0, 6000.0, 12000.0]
        .into_iter()
        .map(|f| EqBandConfig {
            filter_type: "peaking".to_string(),
            freq_hz: f,
            gain_db: 0.0,
            q: 1.4,
        })
        .collect()
}

/// Direct Form II Transposed stereo biquad filter (Audio EQ Cookbook).
#[derive(Clone, Copy)]
struct StereoBiquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1_l: f32,
    z2_l: f32,
    z1_r: f32,
    z2_r: f32,
}

impl StereoBiquad {
    fn bypass() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1_l: 0.0,
            z2_l: 0.0,
            z1_r: 0.0,
            z2_r: 0.0,
        }
    }

    fn from_band(band: &EqBandConfig, sample_rate: f64) -> Self {
        let gain_db = (band.gain_db as f64).clamp(-15.0, 15.0);
        if gain_db.abs() < 0.01 {
            return Self::bypass();
        }
        let nyquist = (sample_rate * 0.48).max(1000.0);
        let freq = (band.freq_hz as f64).clamp(20.0, nyquist);
        let q = (band.q as f64).clamp(0.3, 12.0);
        let a = 10.0_f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / (2.0 * q);

        let (b0, b1, b2, a0, a1, a2) = match band.filter_type.as_str() {
            "lowshelf" => {
                let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
                (
                    a * ((a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha),
                    2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w0),
                    a * ((a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha),
                    (a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha,
                    -2.0 * ((a - 1.0) + (a + 1.0) * cos_w0),
                    (a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha,
                )
            }
            "highshelf" => {
                let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
                (
                    a * ((a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha),
                    -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0),
                    a * ((a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha),
                    (a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha,
                    2.0 * ((a - 1.0) - (a + 1.0) * cos_w0),
                    (a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha,
                )
            }
            _ => {
                // Peaking EQ
                (
                    1.0 + alpha * a,
                    -2.0 * cos_w0,
                    1.0 - alpha * a,
                    1.0 + alpha / a,
                    -2.0 * cos_w0,
                    1.0 - alpha / a,
                )
            }
        };

        let inv_a0 = 1.0 / a0;
        Self {
            b0: (b0 * inv_a0) as f32,
            b1: (b1 * inv_a0) as f32,
            b2: (b2 * inv_a0) as f32,
            a1: (a1 * inv_a0) as f32,
            a2: (a2 * inv_a0) as f32,
            z1_l: 0.0,
            z2_l: 0.0,
            z1_r: 0.0,
            z2_r: 0.0,
        }
    }

    #[inline(always)]
    fn process_stereo(&mut self, l: f32, r: f32) -> (f32, f32) {
        let out_l = self.b0 * l + self.z1_l;
        self.z1_l = self.b1 * l - self.a1 * out_l + self.z2_l;
        self.z2_l = self.b2 * l - self.a2 * out_l;

        let out_r = self.b0 * r + self.z1_r;
        self.z1_r = self.b1 * r - self.a1 * out_r + self.z2_r;
        self.z2_r = self.b2 * r - self.a2 * out_r;

        (out_l, out_r)
    }
}

/// Lowpass-feedback comb filter (Freeverb building block).
struct CombFilter {
    buf: Vec<f32>,
    idx: usize,
    filter_store: f32,
    feedback: f32,
    damp1: f32,
    damp2: f32,
}

impl CombFilter {
    fn new(size: usize) -> Self {
        Self {
            buf: vec![0.0; size.max(16)],
            idx: 0,
            filter_store: 0.0,
            feedback: 0.7,
            damp1: 0.3,
            damp2: 0.7,
        }
    }

    fn set_params(&mut self, feedback: f32, damp: f32) {
        self.feedback = feedback.clamp(0.0, 0.96);
        self.damp1 = damp.clamp(0.0, 0.95);
        self.damp2 = 1.0 - self.damp1;
    }

    fn clear(&mut self) {
        self.buf.fill(0.0);
        self.filter_store = 0.0;
    }

    #[inline(always)]
    fn process(&mut self, input: f32) -> f32 {
        let out = self.buf[self.idx];
        self.filter_store = out * self.damp2 + self.filter_store * self.damp1;
        // Flush denormals
        if self.filter_store.abs() < 1e-20 {
            self.filter_store = 0.0;
        }
        self.buf[self.idx] = input + self.filter_store * self.feedback;
        self.idx += 1;
        if self.idx >= self.buf.len() {
            self.idx = 0;
        }
        out
    }
}

/// Schroeder allpass diffuser.
struct AllpassFilter {
    buf: Vec<f32>,
    idx: usize,
    feedback: f32,
}

impl AllpassFilter {
    fn new(size: usize, feedback: f32) -> Self {
        Self {
            buf: vec![0.0; size.max(8)],
            idx: 0,
            feedback,
        }
    }

    fn clear(&mut self) {
        self.buf.fill(0.0);
    }

    #[inline(always)]
    fn process(&mut self, input: f32) -> f32 {
        let buf_out = self.buf[self.idx];
        let out = -input + buf_out;
        self.buf[self.idx] = input + buf_out * self.feedback;
        self.idx += 1;
        if self.idx >= self.buf.len() {
            self.idx = 0;
        }
        out
    }
}

/// Stereo Freeverb-style algorithmic reverb with 6 character presets.
struct StereoReverb {
    combs_l: Vec<CombFilter>,
    combs_r: Vec<CombFilter>,
    allpasses_l: Vec<AllpassFilter>,
    allpasses_r: Vec<AllpassFilter>,
    wet: f32,
    dry: f32,
    width: f32,
    input_gain: f32,
}

const COMB_TUNINGS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNINGS: [usize; 4] = [556, 441, 341, 225];
const STEREO_SPREAD: usize = 23;

impl StereoReverb {
    fn new(sample_rate: u32) -> Self {
        let scale = (sample_rate as f64 / 44_100.0).max(0.5);
        let combs_l = COMB_TUNINGS
            .iter()
            .map(|&n| CombFilter::new(((n as f64) * scale) as usize))
            .collect();
        let combs_r = COMB_TUNINGS
            .iter()
            .map(|&n| CombFilter::new((((n + STEREO_SPREAD) as f64) * scale) as usize))
            .collect();
        let allpasses_l = ALLPASS_TUNINGS
            .iter()
            .map(|&n| AllpassFilter::new(((n as f64) * scale) as usize, 0.5))
            .collect();
        let allpasses_r = ALLPASS_TUNINGS
            .iter()
            .map(|&n| AllpassFilter::new((((n + STEREO_SPREAD) as f64) * scale) as usize, 0.5))
            .collect();
        Self {
            combs_l,
            combs_r,
            allpasses_l,
            allpasses_r,
            wet: 0.28,
            dry: 0.72,
            width: 0.85,
            input_gain: 0.022,
        }
    }

    fn apply_config(&mut self, preset: &str, mix: f32, decay: f32, damping: f32) {
        let m = mix.clamp(0.0, 1.0);
        let d = decay.clamp(0.0, 1.0);
        let dp = damping.clamp(0.0, 1.0);

        // Character shaping per variation
        let (fb_min, fb_max, damp_bias, width, gain) = match preset {
            "room" => (0.45, 0.76, 0.15, 0.65, 0.024),
            "plate" => (0.62, 0.89, -0.25, 0.95, 0.026),
            "cathedral" => (0.76, 0.95, -0.05, 1.0, 0.020),
            "lofi_tape" => (0.58, 0.86, 0.35, 0.55, 0.023),
            "spring" => (0.50, 0.82, -0.10, 0.40, 0.028),
            _ => (0.64, 0.91, 0.0, 0.90, 0.022), // "hall"
        };

        let feedback = fb_min + (fb_max - fb_min) * d;
        let eff_damp = (dp + damp_bias).clamp(0.05, 0.92);
        for c in &mut self.combs_l {
            c.set_params(feedback, eff_damp);
        }
        for c in &mut self.combs_r {
            c.set_params(feedback, eff_damp);
        }

        self.wet = m;
        self.dry = 1.0 - (m * 0.55);
        self.width = width;
        self.input_gain = gain;
    }

    fn clear(&mut self) {
        for c in &mut self.combs_l {
            c.clear();
        }
        for c in &mut self.combs_r {
            c.clear();
        }
        for a in &mut self.allpasses_l {
            a.clear();
        }
        for a in &mut self.allpasses_r {
            a.clear();
        }
    }

    #[inline(always)]
    fn process_stereo(&mut self, l: f32, r: f32) -> (f32, f32) {
        let mono_in = (l + r) * self.input_gain;
        let mut out_l = 0.0f32;
        let mut out_r = 0.0f32;

        for c in &mut self.combs_l {
            out_l += c.process(mono_in);
        }
        for c in &mut self.combs_r {
            out_r += c.process(mono_in);
        }
        for a in &mut self.allpasses_l {
            out_l = a.process(out_l);
        }
        for a in &mut self.allpasses_r {
            out_r = a.process(out_r);
        }

        let wet1 = self.wet * (self.width * 0.5 + 0.5);
        let wet2 = self.wet * ((1.0 - self.width) * 0.5);

        let final_l = l * self.dry + out_l * wet1 + out_r * wet2;
        let final_r = r * self.dry + out_r * wet1 + out_l * wet2;
        (final_l, final_r)
    }
}

#[inline(always)]
fn soft_limit(x: f32) -> f32 {
    if x.abs() <= 0.94 {
        x
    } else {
        x.signum() * (0.94 + 0.06 * ((x.abs() - 0.94) / 0.06).tanh())
    }
}

pub struct DspProcessor {
    sample_rate: u32,
    config: DspConfig,
    preamp_gain: f32,
    biquads: Vec<StereoBiquad>,
    reverb: StereoReverb,
}

impl DspProcessor {
    pub fn new(sample_rate: u32) -> Self {
        let sr = sample_rate.max(8_000);
        let config = DspConfig::default();
        let mut reverb = StereoReverb::new(sr);
        reverb.apply_config(
            &config.reverb_preset,
            config.reverb_mix,
            config.reverb_decay,
            config.reverb_damping,
        );
        Self {
            sample_rate: sr,
            config,
            preamp_gain: 1.0,
            biquads: Vec::new(),
            reverb,
        }
    }

    pub fn config(&self) -> DspConfig {
        self.config.clone()
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let sr = sample_rate.max(8_000);
        if sr == self.sample_rate {
            return;
        }
        self.sample_rate = sr;
        self.reverb = StereoReverb::new(sr);
        let cfg = self.config.clone();
        self.apply_config(cfg);
    }

    pub fn apply_config(&mut self, mut cfg: DspConfig) {
        cfg.preamp_db = cfg.preamp_db.clamp(-12.0, 6.0);
        cfg.varispeed = cfg.varispeed.clamp(0.5, 1.5);
        cfg.reverb_mix = cfg.reverb_mix.clamp(0.0, 1.0);
        cfg.reverb_decay = cfg.reverb_decay.clamp(0.0, 1.0);
        cfg.reverb_damping = cfg.reverb_damping.clamp(0.0, 1.0);
        cfg.crossfade_sec = cfg.crossfade_sec.clamp(0.0, 12.0);

        let was_reverb_on = self.config.reverb_enabled;
        self.preamp_gain = 10.0_f32.powf(cfg.preamp_db / 20.0);

        let sr = self.sample_rate as f64;
        self.biquads = cfg
            .eq_bands
            .iter()
            .take(12)
            .map(|b| StereoBiquad::from_band(b, sr))
            .collect();

        self.reverb.apply_config(
            &cfg.reverb_preset,
            cfg.reverb_mix,
            cfg.reverb_decay,
            cfg.reverb_damping,
        );
        if was_reverb_on && !cfg.reverb_enabled {
            self.reverb.clear();
        }

        self.config = cfg;
    }

    pub fn reset_tails(&mut self) {
        self.reverb.clear();
    }

    /// Processes interleaved stereo samples in-place. Instant zero-cost bypass when all FX are OFF.
    pub fn process_interleaved(&mut self, buf: &mut [f32]) {
        let eq_on = self.config.eq_enabled;
        let rev_on = self.config.reverb_enabled && self.config.reverb_mix > 0.001;
        if !eq_on && !rev_on {
            return;
        }

        let frames = buf.len() / 2;
        for i in 0..frames {
            let mut l = buf[i * 2];
            let mut r = buf[i * 2 + 1];

            if eq_on {
                l *= self.preamp_gain;
                r *= self.preamp_gain;
                for bq in &mut self.biquads {
                    let (nl, nr) = bq.process_stereo(l, r);
                    l = nl;
                    r = nr;
                }
            }

            if rev_on {
                let (rl, rr) = self.reverb.process_stereo(l, r);
                l = rl;
                r = rr;
            }

            buf[i * 2] = soft_limit(l);
            buf[i * 2 + 1] = soft_limit(r);
        }
    }
}

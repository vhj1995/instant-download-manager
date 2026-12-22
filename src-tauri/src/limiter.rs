use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::{watch, Mutex};
use tokio::time::{Duration, Instant};

struct BucketState {
    tokens: f64,
    last_refill: Instant,
}

/// Async token-bucket rate limiter used for both global and per-download caps.
/// A rate of `0` means unlimited (no sleeping, minimal atomic read overhead).
pub struct TokenBucket {
    rate_bps: AtomicU64,
    state: Mutex<BucketState>,
}

impl TokenBucket {
    pub fn new(initial_rate_bps: u64) -> Arc<Self> {
        Arc::new(Self {
            rate_bps: AtomicU64::new(initial_rate_bps),
            state: Mutex::new(BucketState {
                tokens: initial_rate_bps as f64,
                last_refill: Instant::now(),
            }),
        })
    }

    pub fn set_rate(&self, rate_bps: u64) {
        self.rate_bps.store(rate_bps, Ordering::Relaxed);
    }

    /// Consumes `bytes` tokens, sleeping in short slices so pause/cancel reacts promptly.
    /// Returns `false` if cancelled via `cancel_rx`.
    pub async fn acquire(&self, bytes: usize, cancel_rx: &mut watch::Receiver<bool>) -> bool {
        let mut remaining = bytes as f64;
        if remaining <= 0.0 {
            return true;
        }

        loop {
            if *cancel_rx.borrow() {
                return false;
            }

            let rate = self.rate_bps.load(Ordering::Relaxed);
            if rate == 0 {
                return true;
            }

            let capacity = (rate as f64 * 0.5).max(32_768.0);
            let wait_duration = {
                let mut state = self.state.lock().await;
                let now = Instant::now();
                let elapsed = now.duration_since(state.last_refill).as_secs_f64();
                state.last_refill = now;
                state.tokens = (state.tokens + elapsed * rate as f64).min(capacity);

                if state.tokens >= remaining {
                    state.tokens -= remaining;
                    return true;
                }

                // Take whatever tokens are already available
                if state.tokens > 0.0 {
                    remaining -= state.tokens;
                    state.tokens = 0.0;
                }

                let needed_secs = (remaining / rate as f64).clamp(0.005, 0.06);
                Duration::from_secs_f64(needed_secs)
            };

            tokio::select! {
                _ = tokio::time::sleep(wait_duration) => {}
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        return false;
                    }
                }
            }
        }
    }
}

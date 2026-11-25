use serde::{Deserialize, Serialize};

/// 计时阶段
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Focus,
    ShortBreak,
    LongBreak,
}

/// 计时器状态
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TimerStatus {
    Idle,
    Running,
    Paused,
}

/// 引擎配置（来自设置）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineConfig {
    pub focus_sec: u32,
    pub short_break_sec: u32,
    pub long_break_sec: u32,
    pub long_break_every: u32,
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            focus_sec: 25 * 60,
            short_break_sec: 5 * 60,
            long_break_sec: 15 * 60,
            long_break_every: 4,
        }
    }
}

/// 一次阶段完成的返回信息
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PhaseFinished {
    pub phase: Phase,
    pub duration_sec: u32,
}

/// 推给前端的快照
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerSnapshot {
    pub phase: Phase,
    pub status: TimerStatus,
    pub remaining_sec: u32,
    pub total_sec: u32,
    pub focus_in_cycle: u32,
}

pub struct Engine {
    config: EngineConfig,
    phase: Phase,
    status: TimerStatus,
    remaining_sec: u32,
    focus_in_cycle: u32,
}

impl Engine {
    pub fn new(config: EngineConfig) -> Self {
        let remaining_sec = config.focus_sec;
        Self {
            config,
            phase: Phase::Focus,
            status: TimerStatus::Idle,
            remaining_sec,
            focus_in_cycle: 0,
        }
    }

    pub fn snapshot(&self) -> TimerSnapshot {
        TimerSnapshot {
            phase: self.phase,
            status: self.status,
            remaining_sec: self.remaining_sec,
            total_sec: self.duration_of(self.phase),
            focus_in_cycle: self.focus_in_cycle,
        }
    }

    pub fn start(&mut self) {
        if self.status != TimerStatus::Running {
            self.status = TimerStatus::Running;
        }
    }

    pub fn pause(&mut self) {
        if self.status == TimerStatus::Running {
            self.status = TimerStatus::Paused;
        }
    }

    pub fn toggle(&mut self) -> TimerSnapshot {
        if self.status == TimerStatus::Running {
            self.pause();
        } else {
            self.start();
        }
        self.snapshot()
    }

    pub fn reset(&mut self) {
        self.remaining_sec = self.duration_of(self.phase);
        self.status = TimerStatus::Idle;
    }

    /// 手动跳过：推进到下一阶段并返回被跳过的阶段
    pub fn skip(&mut self) -> PhaseFinished {
        let finished = PhaseFinished {
            phase: self.phase,
            duration_sec: self.duration_of(self.phase),
        };
        self.advance();
        finished
    }

    /// 手动切换阶段
    pub fn set_phase(&mut self, phase: Phase) {
        self.phase = phase;
        self.remaining_sec = self.duration_of(phase);
        self.status = TimerStatus::Idle;
    }

    /// 设置变更后重算时长；空闲阶段直接对齐新时长，运行中不打断
    pub fn apply_config(&mut self, config: EngineConfig) {
        self.config = config;
        if self.status == TimerStatus::Idle {
            self.remaining_sec = self.duration_of(self.phase);
        }
    }

    /// 每秒调用；返回 Some 表示一个阶段刚刚自然走完
    pub fn tick(&mut self) -> Option<PhaseFinished> {
        if self.status != TimerStatus::Running {
            return None;
        }
        if self.remaining_sec > 0 {
            self.remaining_sec -= 1;
        }
        if self.remaining_sec == 0 {
            let finished = PhaseFinished {
                phase: self.phase,
                duration_sec: self.duration_of(self.phase),
            };
            self.advance();
            return Some(finished);
        }
        None
    }

    fn advance(&mut self) {
        self.phase = match self.phase {
            Phase::Focus => {
                self.focus_in_cycle += 1;
                if self.focus_in_cycle >= self.config.long_break_every {
                    self.focus_in_cycle = 0;
                    Phase::LongBreak
                } else {
                    Phase::ShortBreak
                }
            }
            Phase::ShortBreak | Phase::LongBreak => Phase::Focus,
        };
        self.remaining_sec = self.duration_of(self.phase);
        self.status = TimerStatus::Idle;
    }

    fn duration_of(&self, phase: Phase) -> u32 {
        match phase {
            Phase::Focus => self.config.focus_sec,
            Phase::ShortBreak => self.config.short_break_sec,
            Phase::LongBreak => self.config.long_break_sec,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tick_does_nothing_when_idle() {
        let mut e = Engine::new(EngineConfig::default());
        assert_eq!(e.tick(), None);
        assert_eq!(e.snapshot().remaining_sec, 1500);
    }

    #[test]
    fn focus_finish_goes_to_short_break() {
        let mut cfg = EngineConfig::default();
        cfg.focus_sec = 2;
        let mut e = Engine::new(cfg);
        e.start();
        assert!(e.tick().is_none());
        let finished = e.tick().unwrap();
        assert_eq!(finished.phase, Phase::Focus);
        assert_eq!(finished.duration_sec, 2);
        let snap = e.snapshot();
        assert_eq!(snap.phase, Phase::ShortBreak);
        assert_eq!(snap.status, TimerStatus::Idle);
        assert_eq!(snap.remaining_sec, 300);
        assert_eq!(snap.focus_in_cycle, 1);
    }

    #[test]
    fn long_break_every_n_and_cycle_reset() {
        let mut cfg = EngineConfig::default();
        cfg.focus_sec = 1;
        cfg.short_break_sec = 1;
        cfg.long_break_sec = 1;
        cfg.long_break_every = 2;
        let mut e = Engine::new(cfg);
        e.start();
        e.tick();
        assert_eq!(e.snapshot().phase, Phase::ShortBreak);
        e.start();
        e.tick();
        assert_eq!(e.snapshot().phase, Phase::Focus);
        e.start();
        e.tick();
        assert_eq!(e.snapshot().phase, Phase::LongBreak);
        e.start();
        e.tick();
        assert_eq!(e.snapshot().phase, Phase::Focus);
        assert_eq!(e.snapshot().focus_in_cycle, 0);
    }

    #[test]
    fn skip_advances_and_reports_finished_phase() {
        let mut e = Engine::new(EngineConfig::default());
        e.start();
        let finished = e.skip();
        assert_eq!(finished.phase, Phase::Focus);
        assert_eq!(e.snapshot().phase, Phase::ShortBreak);
        assert_eq!(e.snapshot().status, TimerStatus::Idle);
    }

    #[test]
    fn pause_blocks_tick_and_reset_restores() {
        let mut e = Engine::new(EngineConfig::default());
        e.start();
        e.tick();
        e.tick();
        e.pause();
        assert_eq!(e.tick(), None);
        assert_eq!(e.snapshot().remaining_sec, 1498);
        e.reset();
        assert_eq!(e.snapshot().remaining_sec, 1500);
        assert_eq!(e.snapshot().status, TimerStatus::Idle);
    }

    #[test]
    fn toggle_switches_between_running_and_paused() {
        let mut e = Engine::new(EngineConfig::default());
        assert_eq!(e.toggle().status, TimerStatus::Running);
        assert_eq!(e.toggle().status, TimerStatus::Paused);
    }

    #[test]
    fn set_phase_resets_duration_and_idle() {
        let mut e = Engine::new(EngineConfig::default());
        e.start();
        e.set_phase(Phase::LongBreak);
        let snap = e.snapshot();
        assert_eq!(snap.phase, Phase::LongBreak);
        assert_eq!(snap.remaining_sec, 900);
        assert_eq!(snap.status, TimerStatus::Idle);
    }

    #[test]
    fn apply_config_updates_idle_remaining() {
        let mut e = Engine::new(EngineConfig::default());
        let mut cfg = EngineConfig::default();
        cfg.focus_sec = 1800;
        e.apply_config(cfg);
        assert_eq!(e.snapshot().remaining_sec, 1800);
        assert_eq!(e.snapshot().total_sec, 1800);
    }
}

// ===== Tauri 命令 =====

#[tauri::command]
pub fn timer_start(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.start();
    engine.snapshot()
}

#[tauri::command]
pub fn timer_pause(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.pause();
    engine.snapshot()
}

#[tauri::command]
pub fn timer_toggle(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.toggle()
}

#[tauri::command]
pub fn timer_reset(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.reset();
    engine.snapshot()
}

#[tauri::command]
pub fn timer_skip(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.skip();
    engine.snapshot()
}

#[tauri::command]
pub fn timer_snapshot(state: tauri::State<'_, crate::AppState>) -> TimerSnapshot {
    state.engine.lock().unwrap().snapshot()
}

#[tauri::command]
pub fn timer_set_phase(state: tauri::State<'_, crate::AppState>, phase: Phase) -> TimerSnapshot {
    let mut engine = state.engine.lock().unwrap();
    engine.set_phase(phase);
    engine.snapshot()
}

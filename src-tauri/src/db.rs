use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::Emitter;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub title: String,
    pub expected_pomodoros: i32,
    pub completed_pomodoros: i32,
    pub status: String, // todo | done
    pub sort_order: i32,
    pub created_at: String,
    pub updated_at: String,
    /// 提醒时间，本地时间字符串 "YYYY-MM-DD HH:MM:SS"；NULL 表示未设置
    pub remind_at: Option<String>,
    /// 是否已经提醒过（修改 remind_at 会自动重置为 false）
    pub reminded: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayStats {
    pub pomodoros: i32,
    pub focus_sec: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyStat {
    pub date: String, // YYYY-MM-DD
    pub pomodoros: i32,
    pub focus_sec: i32,
}

pub fn run_migrations(conn: &Connection) -> rusqlite::Result<()> {
    migrate_task_reminders(conn)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            expected_pomodoros INTEGER NOT NULL DEFAULT 1,
            completed_pomodoros INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'todo',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            remind_at TEXT,
            reminded INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            task_id INTEGER,
            started_at TEXT NOT NULL,
            ended_at TEXT NOT NULL,
            duration_sec INTEGER NOT NULL,
            completed INTEGER NOT NULL DEFAULT 1
        );",
    )
}

/// 旧库升级：tasks 表补 remind_at / reminded 两列（PRAGMA 判断，重复执行安全）
fn migrate_task_reminders(conn: &Connection) -> rusqlite::Result<()> {
    let has_col = |name: &str| -> rusqlite::Result<bool> {
        let mut stmt = conn.prepare("PRAGMA table_info(tasks)")?;
        let found = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .any(|c| c == name);
        Ok(found)
    };
    // 表还不存在（首次建库）时 PRAGMA 返回空集，直接跳过，建表语句里已含新列
    let table_exists: bool = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tasks'",
            [],
            |r| r.get::<_, i64>(0).map(|n| n > 0),
        )
        .unwrap_or(false);
    if !table_exists {
        return Ok(());
    }
    if !has_col("remind_at")? {
        conn.execute("ALTER TABLE tasks ADD COLUMN remind_at TEXT", [])?;
    }
    if !has_col("reminded")? {
        conn.execute(
            "ALTER TABLE tasks ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    Ok(())
}

const TASK_COLS: &str =
    "id, title, expected_pomodoros, completed_pomodoros, status, sort_order, created_at, updated_at, remind_at, reminded";

fn row_to_task(row: &rusqlite::Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        title: row.get(1)?,
        expected_pomodoros: row.get(2)?,
        completed_pomodoros: row.get(3)?,
        status: row.get(4)?,
        sort_order: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        remind_at: row.get(8)?,
        reminded: row.get(9)?,
    })
}

pub fn list_tasks(conn: &Connection) -> rusqlite::Result<Vec<Task>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {TASK_COLS} FROM tasks
         ORDER BY CASE status WHEN 'todo' THEN 0 ELSE 1 END, sort_order, id"
    ))?;
    let rows = stmt.query_map([], row_to_task)?;
    rows.collect()
}

pub fn create_task(
    conn: &Connection,
    title: &str,
    expected_pomodoros: i32,
    sort_order: i32,
) -> rusqlite::Result<Task> {
    conn.execute(
        "INSERT INTO tasks (title, expected_pomodoros, sort_order) VALUES (?1, ?2, ?3)",
        params![title, expected_pomodoros, sort_order],
    )?;
    let id = conn.last_insert_rowid();
    let mut stmt = conn.prepare(&format!("SELECT {TASK_COLS} FROM tasks WHERE id = ?1"))?;
    stmt.query_row(params![id], row_to_task)
}

pub fn update_task(conn: &Connection, task: &Task) -> rusqlite::Result<()> {
    // 改动提醒时间即视为重新计时，已提醒标记自动重置
    let old_remind_at: Option<String> = conn
        .query_row(
            "SELECT remind_at FROM tasks WHERE id=?1",
            params![task.id],
            |r| r.get(0),
        )
        .unwrap_or(None);
    let reminded = if old_remind_at == task.remind_at {
        task.reminded
    } else {
        false
    };
    conn.execute(
        "UPDATE tasks SET title=?1, expected_pomodoros=?2, status=?3, sort_order=?4,
         remind_at=?5, reminded=?6, updated_at=datetime('now','localtime') WHERE id=?7",
        params![
            task.title,
            task.expected_pomodoros,
            task.status,
            task.sort_order,
            task.remind_at,
            reminded,
            task.id
        ],
    )?;
    Ok(())
}

pub fn delete_task(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM tasks WHERE id=?1", params![id])?;
    Ok(())
}

pub fn get_task(conn: &Connection, id: i64) -> rusqlite::Result<Task> {
    let mut stmt = conn.prepare(&format!("SELECT {TASK_COLS} FROM tasks WHERE id = ?1"))?;
    stmt.query_row(params![id], row_to_task)
}

pub fn increment_task_pomodoros(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE tasks SET completed_pomodoros = completed_pomodoros + 1,
         updated_at=datetime('now','localtime') WHERE id=?1",
        params![id],
    )?;
    Ok(())
}

/// 到期待提醒的 todo 任务：remind_at 非空、未提醒过且时间已到（本地时间字符串可直接比较）
pub fn due_reminders(conn: &Connection) -> rusqlite::Result<Vec<Task>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {TASK_COLS} FROM tasks
         WHERE status='todo' AND remind_at IS NOT NULL AND reminded=0
           AND remind_at <= datetime('now','localtime')
         ORDER BY remind_at"
    ))?;
    let rows = stmt.query_map([], row_to_task)?;
    rows.collect()
}

pub fn mark_reminded(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute("UPDATE tasks SET reminded=1 WHERE id=?1", params![id])?;
    Ok(())
}

pub fn insert_session(
    conn: &Connection,
    type_: &str,
    task_id: Option<i64>,
    started_at: &str,
    ended_at: &str,
    duration_sec: i32,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO sessions (type, task_id, started_at, ended_at, duration_sec)
         VALUES (?1,?2,?3,?4,?5)",
        params![type_, task_id, started_at, ended_at, duration_sec],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn today_stats(conn: &Connection) -> rusqlite::Result<TodayStats> {
    conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(duration_sec),0) FROM sessions
         WHERE type='focus' AND date(ended_at)=date('now','localtime')",
        [],
        |row| {
            Ok(TodayStats {
                pomodoros: row.get(0)?,
                focus_sec: row.get(1)?,
            })
        },
    )
}

/// 最近 7 天（含今天）的每日专注统计，无数据的天补零
pub fn week_stats(conn: &Connection) -> rusqlite::Result<Vec<DailyStat>> {
    let mut stmt = conn.prepare(
        "SELECT date(ended_at) d, COUNT(*), COALESCE(SUM(duration_sec),0) FROM sessions
         WHERE type='focus' AND date(ended_at) >= date('now','localtime','-6 days')
         GROUP BY d",
    )?;
    let map: std::collections::HashMap<String, (i32, i32)> = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, (row.get(1)?, row.get(2)?)))
        })?
        .filter_map(|r| r.ok())
        .collect();
    let mut out = Vec::with_capacity(7);
    for i in (0..7).rev() {
        let date = (chrono::Local::now() - chrono::Duration::days(i))
            .format("%Y-%m-%d")
            .to_string();
        let (pomodoros, focus_sec) = map.get(&date).cloned().unwrap_or((0, 0));
        out.push(DailyStat {
            date,
            pomodoros,
            focus_sec,
        });
    }
    Ok(out)
}

// ===== Tauri 命令 =====

#[tauri::command]
pub fn task_list(state: tauri::State<'_, crate::AppState>) -> Result<Vec<Task>, String> {
    let conn = state.db.lock().unwrap();
    list_tasks(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn task_create(
    state: tauri::State<'_, crate::AppState>,
    title: String,
    expected_pomodoros: i32,
) -> Result<Task, String> {
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("任务标题不能为空".into());
    }
    let conn = state.db.lock().unwrap();
    let sort_order: i32 = conn
        .query_row("SELECT COALESCE(MAX(sort_order),-1)+1 FROM tasks", [], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    create_task(&conn, &title, expected_pomodoros.clamp(1, 20), sort_order)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn task_update(
    state: tauri::State<'_, crate::AppState>,
    app: tauri::AppHandle,
    task: Task,
) -> Result<(), String> {
    if task.title.trim().is_empty() {
        return Err("任务标题不能为空".into());
    }
    let conn = state.db.lock().unwrap();
    let became_done = get_task(&conn, task.id)
        .map(|old| old.status == "todo" && task.status == "done")
        .unwrap_or(false);
    update_task(&conn, &task).map_err(|e| e.to_string())?;
    drop(conn);
    if became_done {
        crate::announce::spawn_broadcast(&app, crate::announce::AnnounceKind::TaskDone);
        let _ = app.emit_to("pet", "pet://celebrate", ());
    }
    Ok(())
}

#[tauri::command]
pub fn task_delete(
    state: tauri::State<'_, crate::AppState>,
    id: i64,
) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    if s.current_task_id == Some(id) {
        s.current_task_id = None;
        let _ = s.save(&state.config_dir);
    }
    drop(s);
    let conn = state.db.lock().unwrap();
    delete_task(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn task_set_current(
    state: tauri::State<'_, crate::AppState>,
    id: Option<i64>,
) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    s.current_task_id = id;
    s.save(&state.config_dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stats_today(state: tauri::State<'_, crate::AppState>) -> Result<TodayStats, String> {
    let conn = state.db.lock().unwrap();
    today_stats(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stats_week(state: tauri::State<'_, crate::AppState>) -> Result<Vec<DailyStat>, String> {
    let conn = state.db.lock().unwrap();
    week_stats(&conn).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        run_migrations(&c).unwrap();
        c
    }

    #[test]
    fn task_crud_roundtrip() {
        let c = mem();
        let t = create_task(&c, "写 PRD", 4, 0).unwrap();
        assert_eq!(t.title, "写 PRD");
        assert_eq!(t.expected_pomodoros, 4);
        assert_eq!(t.status, "todo");

        let mut updated = t.clone();
        updated.status = "done".into();
        update_task(&c, &updated).unwrap();
        assert_eq!(list_tasks(&c).unwrap()[0].status, "done");

        delete_task(&c, t.id).unwrap();
        assert!(list_tasks(&c).unwrap().is_empty());
    }

    #[test]
    fn increment_task_pomodoros_adds_one() {
        let c = mem();
        let t = create_task(&c, "写 PRD", 4, 0).unwrap();
        increment_task_pomodoros(&c, t.id).unwrap();
        increment_task_pomodoros(&c, t.id).unwrap();
        assert_eq!(list_tasks(&c).unwrap()[0].completed_pomodoros, 2);
    }

    #[test]
    fn today_stats_only_counts_todays_focus_sessions() {
        let c = mem();
        let now = chrono::Local::now();
        let today = now.format("%Y-%m-%d %H:%M:%S").to_string();
        let yesterday = (now - chrono::Duration::days(1))
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
        insert_session(&c, "focus", None, &today, &today, 1500).unwrap();
        insert_session(&c, "focus", None, &today, &today, 1500).unwrap();
        insert_session(&c, "focus", None, &yesterday, &yesterday, 1500).unwrap();
        insert_session(&c, "short", None, &today, &today, 300).unwrap();
        let s = today_stats(&c).unwrap();
        assert_eq!(s.pomodoros, 2);
        assert_eq!(s.focus_sec, 3000);
    }

    #[test]
    fn week_stats_returns_7_days_with_zero_fill() {
        let c = mem();
        let now = chrono::Local::now();
        let fmt = "%Y-%m-%d %H:%M:%S";
        let today = now.format(fmt).to_string();
        let three_days_ago = (now - chrono::Duration::days(3)).format(fmt).to_string();
        insert_session(&c, "focus", None, &today, &today, 1500).unwrap();
        insert_session(&c, "focus", None, &three_days_ago, &three_days_ago, 900).unwrap();
        let w = week_stats(&c).unwrap();
        assert_eq!(w.len(), 7);
        assert_eq!(w[6].date, now.format("%Y-%m-%d").to_string());
        assert_eq!(w[6].pomodoros, 1);
        assert_eq!(w[3].pomodoros, 1);
        assert_eq!(w[3].focus_sec, 900);
    }

    #[test]
    fn reminder_roundtrip_and_due_query() {
        let c = mem();
        let t = create_task(&c, "交周报", 2, 0).unwrap();
        assert_eq!(t.remind_at, None);
        assert!(!t.reminded);

        // 设置一个已过期的提醒时间
        let mut with_remind = t.clone();
        with_remind.remind_at = Some("2020-01-01 09:00:00".into());
        update_task(&c, &with_remind).unwrap();
        let due = due_reminders(&c).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, t.id);

        mark_reminded(&c, t.id).unwrap();
        assert!(due_reminders(&c).unwrap().is_empty());

        // 修改提醒时间后 reminded 自动重置
        let mut changed = with_remind.clone();
        changed.remind_at = Some("2099-01-01 09:00:00".into());
        update_task(&c, &changed).unwrap();
        let reloaded = get_task(&c, t.id).unwrap();
        assert!(!reloaded.reminded);

        // 未来时间不会到期
        assert!(due_reminders(&c).unwrap().is_empty());
    }

    #[test]
    fn legacy_table_gets_reminder_columns() {
        // 模拟旧库：手工建不含提醒列的 tasks 表，再跑迁移
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                expected_pomodoros INTEGER NOT NULL DEFAULT 1,
                completed_pomodoros INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'todo',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
            );",
        )
        .unwrap();
        c.execute("INSERT INTO tasks (title) VALUES ('旧任务')", [])
            .unwrap();
        run_migrations(&c).unwrap();
        // 重复执行也安全
        run_migrations(&c).unwrap();
        let t = list_tasks(&c).unwrap().remove(0);
        assert_eq!(t.remind_at, None);
        assert!(!t.reminded);
    }
}

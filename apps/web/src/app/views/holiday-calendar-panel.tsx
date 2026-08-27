"use client";

import { CalendarDays, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { readableApiError } from "../rule-drafts";

/**
 * 法定节假日录入。
 *
 * 为什么必须有这个页面：节假日是国务院每年公布的数据，推导不出来，而排期靠它避开
 * 假期。缺某年日历时第四道准备闸门会直接阻断发布——在此之前，这道闸门在界面上
 * 完全不可见，报错还让人「去年度准备补充」，而那个地方并不存在。
 *
 * 为什么是文本框而不是日期选择器：一年三十来个节假日加五六个补班日，逐个点日历
 * 要按四十多次。业务拿到的是国务院公告，一次粘贴过来最快。格式校验放在保存时做，
 * 错在哪一条会原样报出来。
 */

type CalendarRow = {
  year: number;
  holidays: string[];
  makeUpWorkdays: string[];
  holidayCount: number;
  makeUpCount: number;
  editable: boolean;
};

const toText = (dates: string[]) => dates.join("\n");

const parseCount = (text: string) => text.split(/[\s,，、;；]+/).filter(Boolean).length;

export function HolidayCalendarPanel({
  planningYear,
  request
}: {
  planningYear: number;
  request: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
}) {
  const [rows, setRows] = useState<CalendarRow[]>([]);
  // 默认填下一年：当年的通常早就录好了，需要补的总是还没到的那一年。
  const [year, setYear] = useState(planningYear + 1);
  const [holidayText, setHolidayText] = useState("");
  const [makeUpText, setMakeUpText] = useState("");
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const result = await request<{ calendars: CalendarRow[] }>("/holiday-calendars");
      setRows(result?.calendars ?? []);
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? readableApiError(error.message) : "读取节假日日历失败");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 点已登记的年份可以把它读进表单改，而不是从头再录一遍。 */
  const editRow = (row: CalendarRow) => {
    setYear(row.year);
    setHolidayText(toText(row.holidays));
    setMakeUpText(toText(row.makeUpWorkdays));
    setMessage("");
    setFailed(false);
  };

  const save = async () => {
    setSaving(true);
    setMessage("");
    setFailed(false);
    try {
      const result = await request<{ year: number; holidayCount: number; makeUpCount: number }>(`/holiday-calendars/${year}`, {
        method: "POST",
        body: JSON.stringify({ holidays: holidayText, makeUpWorkdays: makeUpText })
      });
      setMessage(`已保存 ${result.year} 年：法定节假日 ${result.holidayCount} 天，调休补班 ${result.makeUpCount} 天。`);
      await load();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? readableApiError(error.message) : "保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: CalendarRow) => {
    setMessage("");
    setFailed(false);
    try {
      await request(`/holiday-calendars/${row.year}/remove`, { method: "POST" });
      setMessage(`已删除 ${row.year} 年日历。该年度将无法排期，直到重新录入。`);
      await load();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? readableApiError(error.message) : "删除失败");
    }
  };

  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>法定节假日</h2>
          <span>排期会避开法定节假日、并把调休补班日当作工作日。缺少某年日历时，该年度不能排期。</span>
        </div>
        <CalendarDays size={18} color="#0f7578" />
      </div>

      <div className="holiday-year-list">
        {rows.length ? rows.map((row) => (
          <div className="holiday-year-card" key={row.year}>
            <div>
              <strong>{row.year} 年</strong>
              <span className="muted">节假日 {row.holidayCount} 天 · 补班 {row.makeUpCount} 天{row.editable ? "" : " · 系统内置"}</span>
            </div>
            <div className="inline-actions">
              <button className="button compact-button" type="button" onClick={() => editRow(row)}>查看 / 修改</button>
              {row.editable ? (
                <button className="button compact-button" type="button" onClick={() => void remove(row)} title={`删除 ${row.year} 年日历`}>
                  <Trash2 size={14} />
                </button>
              ) : null}
            </div>
          </div>
        )) : <div className="empty compact">尚未登记任何年度</div>}
      </div>

      <div className="holiday-editor">
        <label>
          年度
          <input
            className="search holiday-year-input"
            type="number"
            value={year}
            min={2000}
            max={2100}
            onChange={(event) => setYear(Number(event.target.value))}
          />
        </label>
        <div className="holiday-textarea-grid">
          <label>
            法定节假日（{parseCount(holidayText)} 天）
            <textarea
              className="search holiday-textarea"
              value={holidayText}
              placeholder={`一行一个日期，例如\n${year}-01-01\n${year}-01-02`}
              onChange={(event) => setHolidayText(event.target.value)}
            />
          </label>
          <label>
            调休补班（{parseCount(makeUpText)} 天）
            <textarea
              className="search holiday-textarea"
              value={makeUpText}
              placeholder={`周末需要上班的日期，没有可留空\n例如 ${year}-02-14`}
              onChange={(event) => setMakeUpText(event.target.value)}
            />
          </label>
        </div>
        <div className="inline-actions">
          <button className="button primary" type="button" disabled={saving || !holidayText.trim()} onClick={() => void save()}>
            {saving ? "保存中..." : `保存 ${year} 年日历`}
          </button>
          <span className="muted">日期格式 YYYY-MM-DD，可用换行、逗号或顿号分隔。保存后立即生效。</span>
        </div>
        {message ? <div className={`action-message ${failed ? "warn" : ""}`}>{message}</div> : null}
      </div>
    </section>
  );
}

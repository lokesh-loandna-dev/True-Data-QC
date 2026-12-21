import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** Format Date object -> "YYYY-MM-DD" */
function toYMD(year, monthIndex, day) {
  const y = String(year).padStart(4, '0');
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Parse "YYYY-MM-DD" -> { year, month (0-11), day } | null */
function parseYMD(str) {
  if (!str || typeof str !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, month, day);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

/** Format "YYYY-MM-DD" -> "DD/MM/YYYY" */
function formatDisplay(ymd) {
  const parsed = parseYMD(ymd);
  if (!parsed) return '';
  return `${String(parsed.day).padStart(2, '0')}/${String(parsed.month + 1).padStart(2, '0')}/${String(parsed.year).padStart(4, '0')}`;
}

/** Parse "DD/MM/YYYY" -> "YYYY-MM-DD" | null */
function parseDisplayInput(text) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((text || '').trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]) - 1;
  const year = Number(match[3]);
  const d = new Date(year, month, day);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
    return null;
  }
  return toYMD(year, month, day);
}

/** Build 42 cells (6 rows x 7 cols) for a calendar month grid */
function buildCalendarGrid(year, month) {
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();

  const cells = [];

  // Leading days from previous month
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    const prevDate = new Date(year, month - 1, day);
    cells.push({
      year: prevDate.getFullYear(),
      month: prevDate.getMonth(),
      day,
      ymd: toYMD(prevDate.getFullYear(), prevDate.getMonth(), day),
      inCurrentMonth: false,
    });
  }

  // Current month days
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      year,
      month,
      day,
      ymd: toYMD(year, month, day),
      inCurrentMonth: true,
    });
  }

  // Trailing days from next month to fill 42 cells
  const remaining = 42 - cells.length;
  for (let day = 1; day <= remaining; day++) {
    const nextDate = new Date(year, month + 1, day);
    cells.push({
      year: nextDate.getFullYear(),
      month: nextDate.getMonth(),
      day,
      ymd: toYMD(nextDate.getFullYear(), nextDate.getMonth(), day),
      inCurrentMonth: false,
    });
  }

  return cells;
}

/**
 * Ant Design–style DatePicker with DD/MM/YYYY display format,
 * popup calendar modal/popover with Day / Month / Year views,
 * Today shortcut, and full light/dark theme support.
 *
 * Value and onChange use "YYYY-MM-DD" strings for seamless compatibility.
 */
export default function DatePicker({
  id,
  value = '',
  onChange,
  min,
  max,
  placeholder = 'DD/MM/YYYY',
  title,
  ariaLabel,
  disabled = false,
  compact = false,
  allowClear = false,
  className = '',
  inputClassName = '',
}) {
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const panelRef = useRef(null);

  const todayYMD = useMemo(() => {
    const now = new Date();
    return toYMD(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState('date'); // 'date' | 'month' | 'year'
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [position, setPosition] = useState({ top: 0, left: 0, placement: 'bottom' });

  const displayValue = isEditing ? draftText : formatDisplay(value);

  const initialView = useMemo(() => {
    const parsed = parseYMD(value) || parseYMD(todayYMD);
    return { year: parsed.year, month: parsed.month };
  }, [value, todayYMD]);

  const [viewYear, setViewYear] = useState(initialView.year);
  const [viewMonth, setViewMonth] = useState(initialView.month);

  const isDisabledDate = useCallback(
    (ymd) => {
      if (min && ymd < min) return true;
      if (max && ymd > max) return true;
      return false;
    },
    [min, max]
  );

  const emitChange = useCallback(
    (nextYmd) => {
      if (!onChange) return;
      onChange(nextYmd);
    },
    [onChange]
  );

  const openPicker = useCallback(() => {
    if (disabled) return;
    const base = parseYMD(value) || parseYMD(todayYMD);
    if (base) {
      setViewYear(base.year);
      setViewMonth(base.month);
    }
    setViewMode('date');
    setOpen(true);
  }, [disabled, value, todayYMD]);

  const closePicker = useCallback(() => {
    setOpen(false);
    setViewMode('date');
    setIsEditing(false);
    setDraftText('');
  }, []);

  // Compute portal popover coordinates anchored to trigger
  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const panelWidth = 280;
    const panelHeight = 316;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left;
    if (left + panelWidth > vw - 8) {
      left = Math.max(8, rect.right - panelWidth);
    }
    if (left < 8) left = 8;

    const spaceBelow = vh - rect.bottom;
    const spaceAbove = rect.top;
    let top;
    let placement = 'bottom';

    if (spaceBelow < panelHeight + gap && spaceAbove > panelHeight + gap) {
      top = Math.max(8, rect.top - panelHeight - gap);
      placement = 'top';
    } else {
      top = Math.min(vh - panelHeight - 8, rect.bottom + gap);
      if (top < 8) top = 8;
    }

    setPosition({ top, left, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  // Reposition on scroll/resize while open
  useEffect(() => {
    if (!open) return;
    const handleReposition = () => updatePosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  // Close on outside click or Escape key
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e) => {
      if (
        triggerRef.current?.contains(e.target) ||
        panelRef.current?.contains(e.target)
      ) {
        return;
      }
      closePicker();
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        closePicker();
        inputRef.current?.blur();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, closePicker]);

  const handleSelectDate = (cell) => {
    if (isDisabledDate(cell.ymd)) return;
    setIsEditing(false);
    setDraftText('');
    emitChange(cell.ymd);
    setOpen(false);
    setViewMode('date');
  };

  const handleSelectToday = () => {
    if (isDisabledDate(todayYMD)) return;
    setIsEditing(false);
    setDraftText('');
    emitChange(todayYMD);
    setOpen(false);
    setViewMode('date');
  };

  const handleClear = (e) => {
    e.stopPropagation();
    setIsEditing(false);
    setDraftText('');
    emitChange('');
    setOpen(false);
  };

  const handleInputChange = (e) => {
    const raw = e.target.value;
    setIsEditing(true);
    setDraftText(raw);
    if (!raw.trim()) {
      emitChange('');
      return;
    }
    const parsedYmd = parseDisplayInput(raw);
    if (parsedYmd && !isDisabledDate(parsedYmd)) {
      emitChange(parsedYmd);
      const parts = parseYMD(parsedYmd);
      if (parts) {
        setViewYear(parts.year);
        setViewMonth(parts.month);
      }
    }
  };

  const handleInputBlur = () => {
    setIsEditing(false);
    setDraftText('');
  };

  const handleInputKeyDown = (e) => {
    if (e.key === 'Enter') {
      const parsedYmd = parseDisplayInput(displayValue);
      if (parsedYmd && !isDisabledDate(parsedYmd)) {
        emitChange(parsedYmd);
        setIsEditing(false);
        setDraftText('');
        setOpen(false);
      } else if (!open) {
        openPicker();
      }
    } else if (e.key === 'ArrowDown' && !open) {
      e.preventDefault();
      openPicker();
    }
  };

  const stepMonth = (delta) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const stepYear = (delta) => {
    setViewYear((y) => y + delta);
  };

  const decadeStart = Math.floor(viewYear / 10) * 10;
  const yearCells = useMemo(() => {
    const items = [];
    for (let y = decadeStart - 1; y <= decadeStart + 10; y++) {
      items.push({ year: y, inDecade: y >= decadeStart && y <= decadeStart + 9 });
    }
    return items;
  }, [decadeStart]);

  const calendarCells = useMemo(
    () => buildCalendarGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const todayDisabled = isDisabledDate(todayYMD);

  const panelContent = open && (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={ariaLabel || title || 'Date picker'}
      data-datepicker-panel="true"
      style={{
        position: 'fixed',
        top: `${position.top}px`,
        left: `${position.left}px`,
        width: '280px',
        zIndex: 1050,
        transformOrigin: position.placement === 'top' ? 'bottom left' : 'top left',
      }}
      className="bg-[var(--bg-surface)] border border-[var(--border)] dark:border-[#334155] rounded-lg shadow-xl text-[var(--text-primary)] select-none overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-2.5 py-2 border-b border-[var(--border)] dark:border-[#2D3748]">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => (viewMode === 'year' ? stepYear(-10) : stepYear(-1))}
            className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            aria-label={viewMode === 'year' ? 'Previous decade' : 'Previous year'}
            title={viewMode === 'year' ? 'Previous decade' : 'Previous year'}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7M18 19l-7-7 7-7" />
            </svg>
          </button>
          {viewMode === 'date' && (
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              aria-label="Previous month"
              title="Previous month"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
        </div>

        {/* Center Month / Year Header */}
        <div className="flex items-center gap-1.5 text-[13px] font-semibold">
          {viewMode === 'date' && (
            <>
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className="px-1 py-0.5 rounded hover:text-[var(--primary)] transition-colors cursor-pointer"
              >
                {MONTH_SHORT[viewMonth]}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('year')}
                className="px-1 py-0.5 rounded hover:text-[var(--primary)] transition-colors cursor-pointer"
              >
                {viewYear}
              </button>
            </>
          )}
          {viewMode === 'month' && (
            <button
              type="button"
              onClick={() => setViewMode('year')}
              className="px-1.5 py-0.5 rounded hover:text-[var(--primary)] transition-colors cursor-pointer"
            >
              {viewYear}
            </button>
          )}
          {viewMode === 'year' && (
            <span className="px-1.5 py-0.5 text-[var(--text-primary)]">
              {decadeStart}–{decadeStart + 9}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5">
          {viewMode === 'date' && (
            <button
              type="button"
              onClick={() => stepMonth(1)}
              className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              aria-label="Next month"
              title="Next month"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => (viewMode === 'year' ? stepYear(10) : stepYear(1))}
            className="w-6 h-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            aria-label={viewMode === 'year' ? 'Next decade' : 'Next year'}
            title={viewMode === 'year' ? 'Next decade' : 'Next year'}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M6 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-2.5">
        {viewMode === 'date' && (
          <>
            <div className="grid grid-cols-7 mb-1">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="h-7 flex items-center justify-center text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {wd}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-0.5">
              {calendarCells.map((cell) => {
                const isSelected = value === cell.ymd;
                const isToday = todayYMD === cell.ymd;
                const cellDisabled = isDisabledDate(cell.ymd);
                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    disabled={cellDisabled}
                    onClick={() => handleSelectDate(cell)}
                    title={formatDisplay(cell.ymd)}
                    className={[
                      'mx-auto w-7 h-7 flex items-center justify-center rounded-md text-xs transition-colors',
                      cellDisabled
                        ? 'text-[var(--text-disabled)] opacity-45 cursor-not-allowed'
                        : 'cursor-pointer',
                      isSelected
                        ? 'bg-[var(--primary)] text-white font-semibold hover:bg-[var(--primary-hover)]'
                        : cellDisabled
                          ? ''
                          : cell.inCurrentMonth
                            ? 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                            : 'text-[var(--text-disabled)] hover:bg-[var(--bg-elevated)]',
                      !isSelected && isToday
                        ? 'border border-[var(--primary)] text-[var(--primary)] font-semibold'
                        : '',
                    ].join(' ')}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {viewMode === 'month' && (
          <div className="grid grid-cols-3 gap-2 py-2">
            {MONTH_SHORT.map((label, idx) => {
              const isCurrent = viewMonth === idx;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setViewMonth(idx);
                    setViewMode('date');
                  }}
                  title={MONTH_NAMES[idx]}
                  className={[
                    'h-9 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    isCurrent
                      ? 'bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]',
                  ].join(' ')}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {viewMode === 'year' && (
          <div className="grid grid-cols-3 gap-2 py-2">
            {yearCells.map((item) => {
              const isCurrent = viewYear === item.year;
              return (
                <button
                  key={item.year}
                  type="button"
                  onClick={() => {
                    setViewYear(item.year);
                    setViewMode('month');
                  }}
                  className={[
                    'h-9 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    isCurrent
                      ? 'bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]'
                      : item.inDecade
                        ? 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                        : 'text-[var(--text-disabled)] hover:bg-[var(--bg-elevated)]',
                  ].join(' ')}
                >
                  {item.year}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      {viewMode === 'date' && (
        <div className="flex items-center justify-center py-2 border-t border-[var(--border)] dark:border-[#2D3748]">
          <button
            type="button"
            disabled={todayDisabled}
            onClick={handleSelectToday}
            className={[
              'text-xs font-semibold transition-colors px-2 py-0.5 rounded',
              todayDisabled
                ? 'text-[var(--text-disabled)] cursor-not-allowed opacity-50'
                : 'text-[var(--primary)] hover:text-[var(--primary-hover)] cursor-pointer',
            ].join(' ')}
          >
            Today
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={triggerRef}
      title={title}
      onClick={() => {
        if (!open) openPicker();
        inputRef.current?.focus();
      }}
      className={[
        compact
          ? 'group relative inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--bg-surface)]/70 transition-colors cursor-pointer'
          : 'group relative inline-flex items-center justify-between gap-2 h-9 px-2.5 bg-[var(--bg-elevated)] border border-[var(--border)] dark:border-[#334155] hover:border-[var(--primary)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary)]/20 rounded-md transition-all cursor-pointer',
        disabled ? 'opacity-50 cursor-not-allowed pointer-events-none' : '',
        className,
      ].join(' ')}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={displayValue}
        placeholder={placeholder}
        aria-label={ariaLabel || title || 'Date'}
        disabled={disabled}
        autoComplete="off"
        onFocus={openPicker}
        onChange={handleInputChange}
        onBlur={handleInputBlur}
        onKeyDown={handleInputKeyDown}
        className={[
          'bg-transparent border-0 p-0 text-[var(--text-primary)] placeholder:text-[var(--text-disabled)] focus:outline-none cursor-pointer',
          compact
            ? 'text-[11px] sm:text-xs w-[74px] sm:w-[82px]'
            : 'text-xs w-full min-w-[92px]',
          inputClassName,
        ].join(' ')}
      />

      <div className="flex items-center shrink-0">
        {allowClear && value ? (
          <button
            type="button"
            onClick={handleClear}
            className="text-[var(--text-disabled)] hover:text-[var(--text-primary)] p-0.5 rounded transition-colors cursor-pointer"
            aria-label="Clear date"
          >
            <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        ) : !compact ? (
          <svg
            className="w-3.5 h-3.5 text-[var(--text-disabled)] group-hover:text-[var(--primary)] transition-colors"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ) : null}
      </div>

      {typeof document !== 'undefined' && createPortal(panelContent, document.body)}
    </div>
  );
}

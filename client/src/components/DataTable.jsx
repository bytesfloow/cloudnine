import React, { useMemo, useState } from 'react';
import { IconArrowDown, IconSortAsc } from '../windows/finder/FinderIcons.jsx';

/* ============================================================================
   全站数据表（R3 / APPS-17）
   ----------------------------------------------------------------------------
   视觉口径 = Finder 列表：表头 36 / 行 40 / 13px / r8，hover / 选中 / 点击表头排序。
   需要更密的表（如压缩包内清单）时传 compact：表头 28 / 行 32 / 12px，
   读取 tokens.css 的 --ui-table-compact-*（`--ui-table-compact` 为档位标记）。
   行选中只做视觉态，不写业务 store；调用方可按需读取。
   ============================================================================ */

function cmp(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
}

export default function DataTable({
  columns, rows, rowKey, initialSort = null, compact = false, layout = 'fixed',
  ariaLabel = '数据表', selectedKey, onSelect, minWidth = 0,
}) {
  const [sort, setSort] = useState(initialSort);
  const [localSel, setLocalSel] = useState(null);
  const sel = selectedKey !== undefined ? selectedKey : localSel;

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const value = col.sortValue || ((r) => r[col.key]);
    return [...rows].sort((a, b) => cmp(value(a), value(b)) * (sort.asc ? 1 : -1));
  }, [rows, sort, columns]);

  const toggleSort = (key) => {
    setSort((s) => (s?.key === key ? { key, asc: !s.asc } : { key, asc: true }));
  };

  const pick = (key) => {
    if (onSelect) onSelect(key);
    else setLocalSel((k) => (k === key ? null : key));
  };

  return (
    <div className={`ui-table-wrap${compact ? ' is-compact' : ''}`}>
      {/* 列多时表格按 minWidth 变宽，横向滚动只落在 .ui-table-wrap 里（APPS-14） */}
      <table
        className={`ui-table${compact ? ' table-compact' : ''}${layout === 'auto' ? ' layout-auto' : ''}`}
        aria-label={ariaLabel}
        style={minWidth ? { minWidth } : undefined}
      >
        {layout !== 'auto' && (
          <colgroup>
            {columns.map((c) => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}
          </colgroup>
        )}
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={c.align === 'right' ? 'is-right' : undefined}
                aria-sort={sort?.key === c.key ? (sort.asc ? 'ascending' : 'descending') : undefined}
              >
                {c.sortable === false ? (
                  <span className="ui-th-label">{c.label}</span>
                ) : (
                  <button type="button" className="ui-th-btn" onClick={() => toggleSort(c.key)}>
                    <span className="ui-th-label">{c.label}</span>
                    {sort?.key === c.key && (
                      <span className="ui-sort" aria-hidden="true">{sort.asc ? <IconSortAsc size={10} /> : <IconArrowDown size={10} />}</span>
                    )}
                  </button>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => {
            const key = rowKey ? rowKey(row, i) : i;
            const isSel = sel != null && sel === key;
            return (
              <tr
                key={key}
                className={isSel ? 'is-selected' : undefined}
                aria-selected={isSel}
                onClick={() => pick(key)}
              >
                {columns.map((c) => {
                  const content = c.render ? c.render(row, i) : row[c.key];
                  return (
                    <td key={c.key} className={c.align === 'right' ? 'is-right' : undefined} title={typeof content === 'string' ? content : undefined}>
                      {content}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

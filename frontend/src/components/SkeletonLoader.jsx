import React from 'react';

/**
 * Base atomic Skeleton block with compositor-friendly shimmer effect.
 * Colors and reduced-motion behavior are driven by CSS tokens in index.css.
 */
export const Skeleton = ({
  className = '',
  width = 'w-full',
  height = 'h-4',
  rounded = 'rounded-md',
  style = {}
}) => {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer ${width} ${height} ${rounded} ${className}`}
      style={style}
    />
  );
};

const TEXT_WIDTH_PRESETS = ['w-3/4', 'w-1/2', 'w-4/5', 'w-2/3', 'w-3/5'];
const BADGE_ACCESSORS = new Set([
  'status',
  'final_result',
  'result',
  'role',
  'ingestion_mode',
  'severity',
  'state'
]);

/**
 * Resolve a realistic skeleton shape that mirrors the column's actual content type.
 */
const renderTableCellSkeleton = (col, rIdx, cIdx, density, delayStyle) => {
  const accessor = col?.accessor;
  const headerText = typeof col?.header === 'string' ? col.header.toLowerCase() : '';
  const barHeight = density === 'compact' ? 'h-3.5' : 'h-4';

  if (accessor === 'selection') {
    return <Skeleton width="w-4" height="h-4" rounded="rounded" style={delayStyle} />;
  }

  if (accessor === 'sno' || (accessor === 'id' && headerText.startsWith('s.no'))) {
    return <Skeleton width="w-6" height={barHeight} rounded="rounded" style={delayStyle} />;
  }

  if (accessor === 'actions' || accessor === 'action') {
    return (
      <div className="flex items-center gap-1.5">
        <Skeleton width="w-7" height="h-7" rounded="rounded-lg" style={delayStyle} />
        <Skeleton width="w-7" height="h-7" rounded="rounded-lg" style={delayStyle} />
      </div>
    );
  }

  if (BADGE_ACCESSORS.has(accessor)) {
    const badgeWidth = (rIdx + cIdx) % 2 === 0 ? 'w-16' : 'w-20';
    return (
      <Skeleton
        width={badgeWidth}
        height={density === 'compact' ? 'h-5' : 'h-5.5'}
        rounded="rounded-full"
        style={delayStyle}
      />
    );
  }

  if (col?.align === 'right') {
    const numWidth = (rIdx + cIdx) % 2 === 0 ? 'w-12' : 'w-16';
    return <Skeleton width={numWidth} height={barHeight} rounded="rounded-md" style={delayStyle} />;
  }

  const widthClass = TEXT_WIDTH_PRESETS[(rIdx * 3 + cIdx) % TEXT_WIDTH_PRESETS.length];
  return <Skeleton width={widthClass} height={barHeight} rounded="rounded-md" style={delayStyle} />;
};

/**
 * TableSkeleton renders table rows matching DataTable's exact cell padding,
 * column widths, alignments, and content shapes (badges, actions, numbers, text).
 */
export const TableSkeleton = ({
  rows = 5,
  cols = 5,
  columns = [],
  density = 'normal',
  showBorders = true
}) => {
  const rowArray = Array.from({ length: rows });
  const colItems = columns.length > 0 ? columns : Array.from({ length: cols }, () => null);
  const cellPadding = density === 'compact' ? 'px-2.5 py-1.5' : 'px-3 py-2';

  return (
    <>
      {rowArray.map((_, rIdx) => {
        const delayStyle = { '--skeleton-delay': `${Math.min(rIdx, 7) * 60}ms` };
        const rowOpacity = rIdx >= rows - 2 && rows > 3 ? (rIdx === rows - 1 ? 'opacity-60' : 'opacity-80') : '';

        return (
          <tr
            key={`skel-row-${rIdx}`}
            aria-hidden="true"
            className={`border-b border-[var(--border)] dark:border-[#2D3748] bg-[var(--bg-surface)] dark:bg-[#111827] ${rowOpacity}`}
          >
            {colItems.map((col, cIdx) => {
              const alignClass =
                col?.align === 'right'
                  ? 'justify-end'
                  : col?.align === 'center'
                    ? 'justify-center'
                    : 'justify-start';

              return (
                <td
                  key={`skel-cell-${rIdx}-${cIdx}`}
                  className={`${cellPadding} align-middle border-b border-[var(--border)] ${
                    showBorders ? 'border-r border-[var(--border)] last:border-r-0' : ''
                  }`}
                  style={col?.cellStyle || col?.style || undefined}
                >
                  <div className={`flex items-center ${alignClass} min-h-[20px]`}>
                    {renderTableCellSkeleton(col, rIdx, cIdx, density, delayStyle)}
                  </div>
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
};

/**
 * TableCardSkeleton renders mobile card loading placeholders using the shared shimmer.
 */
export const TableCardSkeleton = ({ count = 5 }) => {
  return (
    <>
      {Array.from({ length: count }).map((_, idx) => {
        const delayStyle = { '--skeleton-delay': `${Math.min(idx, 5) * 60}ms` };
        return (
          <div
            key={`skel-card-${idx}`}
            aria-hidden="true"
            className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Skeleton width="w-5" height="h-5" rounded="rounded" style={delayStyle} />
                <Skeleton width="w-32" height="h-4" rounded="rounded-md" style={delayStyle} />
              </div>
              <Skeleton width="w-16" height="h-5" rounded="rounded-full" style={delayStyle} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Skeleton width="w-14" height="h-2.5" style={delayStyle} />
                <Skeleton width="w-20" height="h-3.5" style={delayStyle} />
              </div>
              <div className="space-y-1.5">
                <Skeleton width="w-14" height="h-2.5" style={delayStyle} />
                <Skeleton width="w-20" height="h-3.5" style={delayStyle} />
              </div>
              <div className="space-y-1.5">
                <Skeleton width="w-14" height="h-2.5" style={delayStyle} />
                <Skeleton width="w-24" height="h-3.5" style={delayStyle} />
              </div>
              <div className="space-y-1.5">
                <Skeleton width="w-14" height="h-2.5" style={delayStyle} />
                <Skeleton width="w-16" height="h-3.5" style={delayStyle} />
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
};

/**
 * CardSkeleton renders grid of statistical summary cards
 */
export const CardSkeleton = ({ count = 4 }) => {
  const cards = Array.from({ length: count });
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 w-full">
      {cards.map((_, idx) => (
        <div
          key={`skel-card-${idx}`}
          className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-2xl p-5 shadow-xs flex flex-col justify-between space-y-3 transition-colors"
        >
          <div className="flex items-center justify-between">
            <Skeleton width="w-24" height="h-3" />
            <Skeleton width="w-6" height="h-6" rounded="rounded-full" />
          </div>
          <Skeleton width="w-16" height="h-7" rounded="rounded-lg" />
          <Skeleton width="w-full" height="h-1.5" rounded="rounded-full" />
        </div>
      ))}
    </div>
  );
};

/**
 * ModalSkeleton renders loading state inside detail modals
 */
export const ModalSkeleton = () => {
  return (
    <div className="p-6 bg-[var(--bg-app)] space-y-6 animate-fade-in flex-1 flex flex-col min-h-0">
      {/* Header bar */}
      <div className="bg-[var(--bg-surface)] rounded-2xl p-4 border border-[var(--border)] shadow-xs flex items-center justify-between">
        <div className="space-y-2">
          <Skeleton width="w-48" height="h-5" />
          <Skeleton width="w-32" height="h-3" />
        </div>
        <div className="flex gap-2">
          <Skeleton width="w-20" height="h-8" rounded="rounded-xl" />
          <Skeleton width="w-24" height="h-8" rounded="rounded-xl" />
        </div>
      </div>

      {/* Tabs bar */}
      <div className="flex gap-3 border-b border-[var(--border)] pb-2">
        <Skeleton width="w-28" height="h-7" rounded="rounded-lg" />
        <Skeleton width="w-28" height="h-7" rounded="rounded-lg" />
      </div>

      {/* Content cards / table */}
      <CardSkeleton count={4} />

      <div className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border)] p-4 space-y-3 flex-1">
        <div className="flex justify-between items-center mb-4">
          <Skeleton width="w-36" height="h-4" />
          <Skeleton width="w-44" height="h-8" rounded="rounded-lg" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={`modal-skel-line-${i}`} width="w-full" height="h-8" rounded="rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  );
};

/**
 * UploadSkeleton renders loading feedback during file parsing/upload
 */
export const UploadSkeleton = () => {
  return (
    <div className="bg-[var(--bg-surface)] rounded-3xl border-2 border-dashed border-[var(--primary)]/30 p-8 flex flex-col items-center justify-center space-y-4 text-center">
      <Skeleton width="w-16" height="h-16" rounded="rounded-full" />
      <Skeleton width="w-56" height="h-5" />
      <Skeleton width="w-80" height="h-3.5" />
      <div className="w-full max-w-md space-y-2 pt-2">
        <Skeleton width="w-full" height="h-2" rounded="rounded-full" />
        <div className="flex justify-between">
          <Skeleton width="w-20" height="h-3" />
          <Skeleton width="w-12" height="h-3" />
        </div>
      </div>
    </div>
  );
};

/**
 * PageContentSkeleton renders only the main content loading layout inside the persistent Header shell
 */
export const PageContentSkeleton = () => {
  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-app)] overflow-hidden pt-[60px]">
      <main className="flex-1 flex flex-col min-h-0 max-w-7xl 2xl:max-w-[1920px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        <div className="flex justify-between items-center flex-shrink-0">
          <div className="space-y-1.5">
            <Skeleton width="w-48" height="h-7" rounded="rounded-lg" />
            <Skeleton width="w-72" height="h-4" />
          </div>
          <div className="flex gap-2">
            <Skeleton width="w-24" height="h-9" rounded="rounded-xl" />
            <Skeleton width="w-32" height="h-9" rounded="rounded-xl" />
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-[var(--bg-surface)] rounded-2xl border border-[var(--border)] p-4 shadow-sm flex flex-col space-y-3">
          <div className="flex justify-between items-center pb-2 border-b border-[var(--border)]">
            <Skeleton width="w-64" height="h-9" rounded="rounded-xl" />
            <div className="flex gap-2">
              <Skeleton width="w-20" height="h-8" rounded="rounded-lg" />
              <Skeleton width="w-20" height="h-8" rounded="rounded-lg" />
            </div>
          </div>
          <div className="flex-1 space-y-2 pt-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={`content-skel-line-${i}`} width="w-full" height="h-10" rounded="rounded-lg" />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
};

/**
 * PageSkeleton renders full page loading layout when initializing session or auth state
 */
export const PageSkeleton = () => {
  return (
    <div className="h-screen flex flex-col bg-[var(--bg-app)] overflow-hidden pt-[60px]">
      {/* Header skeleton */}
      <div className="w-full h-[60px] bg-[var(--bg-header)] border-b border-[var(--border)] shadow-sm flex items-center px-6 justify-between fixed top-0 left-0 z-50">
        <div className="flex items-center space-x-8">
          <Skeleton width="w-32" height="h-7" rounded="rounded-lg" />
          <div className="hidden md:flex space-x-6">
            <Skeleton width="w-24" height="h-5" />
            <Skeleton width="w-28" height="h-5" />
            <Skeleton width="w-24" height="h-5" />
          </div>
        </div>
        <div className="flex items-center space-x-3">
          <Skeleton width="w-8" height="h-8" rounded="rounded-full" />
          <Skeleton width="w-20" height="h-4" />
        </div>
      </div>

      {/* Main content skeleton */}
      <main className="flex-1 flex flex-col min-h-0 max-w-7xl 2xl:max-w-[1920px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        <div className="flex justify-between items-center flex-shrink-0">
          <div className="space-y-1.5">
            <Skeleton width="w-48" height="h-7" rounded="rounded-lg" />
            <Skeleton width="w-72" height="h-4" />
          </div>
          <div className="flex gap-2">
            <Skeleton width="w-24" height="h-9" rounded="rounded-xl" />
            <Skeleton width="w-32" height="h-9" rounded="rounded-xl" />
          </div>
        </div>

        {/* Content body skeleton */}
        <div className="flex-1 min-h-0 bg-[var(--bg-surface)] rounded-2xl border border-[var(--border)] p-4 shadow-sm flex flex-col space-y-3">
          <div className="flex justify-between items-center pb-2 border-b border-[var(--border)]">
            <Skeleton width="w-64" height="h-9" rounded="rounded-xl" />
            <div className="flex gap-2">
              <Skeleton width="w-20" height="h-8" rounded="rounded-lg" />
              <Skeleton width="w-20" height="h-8" rounded="rounded-lg" />
            </div>
          </div>
          <div className="flex-1 space-y-2 pt-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={`page-skel-line-${i}`} width="w-full" height="h-10" rounded="rounded-lg" />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
};

export default Skeleton;

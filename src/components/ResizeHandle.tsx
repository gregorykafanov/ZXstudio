import React from 'react';

interface ResizeHandleProps {
  direction: 'horizontal' | 'vertical';
  onDragStart: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  title?: string;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  direction,
  onDragStart,
  onDoubleClick,
  title = 'Потяните для изменения размера (двойной клик — сброс)',
}) => {
  const isHoriz = direction === 'horizontal';

  return (
    <div
      role="separator"
      aria-orientation={isHoriz ? 'vertical' : 'horizontal'}
      title={title}
      onPointerDown={onDragStart}
      onDoubleClick={onDoubleClick}
      className={`group relative z-20 shrink-0 select-none bg-[#232A3B] transition-colors hover:bg-sky-500/70 active:bg-sky-400 ${
        isHoriz
          ? 'w-[3px] cursor-col-resize'
          : 'h-[3px] cursor-row-resize'
      }`}
    >
      {/* Expanded invisible hit area for effortless grabbing */}
      <div
        className={`absolute ${
          isHoriz ? 'inset-y-0 -left-1.5 -right-1.5' : 'inset-x-0 -top-1.5 -bottom-1.5'
        }`}
      />
    </div>
  );
};

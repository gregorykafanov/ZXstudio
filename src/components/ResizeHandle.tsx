import React from 'react';

interface ResizeHandleProps {
  direction: 'horizontal' | 'vertical';
  onDragStart: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  title?: string;
  locked?: boolean;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  direction,
  onDragStart,
  onDoubleClick,
  title = 'Потяните для изменения размера (двойной клик — сброс)',
  locked = false,
}) => {
  const isHoriz = direction === 'horizontal';

  if (locked) {
    return (
      <div
        role="separator"
        aria-orientation={isHoriz ? 'vertical' : 'horizontal'}
        aria-disabled="true"
        className={`shrink-0 select-none bg-[#232A3B] ${isHoriz ? 'w-[3px]' : 'h-[3px]'}`}
      />
    );
  }

  return (
    <div
      role="separator"
      aria-orientation={isHoriz ? 'vertical' : 'horizontal'}
      title={title}
      onPointerDown={onDragStart}
      onDoubleClick={onDoubleClick}
      className={`group relative z-20 shrink-0 touch-none select-none bg-[#232A3B] transition-colors hover:bg-sky-500/70 active:bg-sky-400 ${
        isHoriz
          ? 'w-[3px] cursor-col-resize'
          : 'h-[3px] cursor-row-resize'
      }`}
    >
      {/* Compact hit area so touch scrolling near panel edges does not snag */}
      <div
        className={`absolute touch-none ${
          isHoriz ? 'inset-y-0 -left-[3px] -right-[3px]' : 'inset-x-0 -top-[3px] -bottom-[3px]'
        }`}
      />
    </div>
  );
};

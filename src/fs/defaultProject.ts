import { ProjectNode } from '../types/ide';

export interface ProjectTemplate {
  id: string;
  name: string;
  nodes: ProjectNode[];
}

export const DEMO_PROJECT_NODES: ProjectNode[] = [
  {
    id: 'file-main',
    name: 'main.asm',
    type: 'file',
    parentId: null,
    content: `; ============================================
; ZXstudio — Демо-проект ZX Spectrum 48K (Z80)
; Главный файл: подключает модули из папок lib/ и gfx/
; Поставьте точку останова кликом слева от номера строки!
; ============================================

        ORG #8000               ; Точка входа программы в RAM

start:
        DI                      ; Отключаем прерывания на время инициализации
        LD SP, #FF40            ; Устанавливаем вершину стека

        LD A, BORDER_BLACK
        CALL set_border         ; Задаём чёрный бордюр (порт #FE)
        CALL cls_screen         ; Очищаем экран (VRAM #4000..#5AFF)

        ; Выводим заголовок цветом Cyan + Bright
        LD HL, msg_title
        LD DE, #4000 + 2        ; Первая строка экрана, колонка 2
        LD B, #45               ; Атрибут: Bright(64) + Cyan Ink(5) + Black Paper(0)
        CALL print_string

        ; Выводим подсказку ниже
        LD HL, msg_hint
        LD DE, #4040 + 2        ; 3-я знакострока экрана
        LD B, #47               ; Bright + White Ink
        CALL print_string

        ; Рисуем цветную декоративную полосу атрибутов
        CALL draw_color_bar

        EI                      ; Включаем прерывания IM1 (50 Гц)

        ; Начальные координаты спрайта: B = X (0..31), C = Y (5..22)
        LD B, 15
        LD C, 12
        LD D, 1                 ; dX = +1
        LD E, 1                 ; dY = +1

main_loop:
        HALT                    ; Ждём кадровый импульс 50 Гц

        PUSH BC
        PUSH DE
        CALL erase_sprite       ; Стираем старую позицию спрайта
        POP DE
        POP BC

        ; Обновляем координаты и проверяем границы
        CALL move_sprite

        PUSH BC
        PUSH DE
        CALL draw_sprite        ; Рисуем спрайт в новой позиции
        POP DE
        POP BC

        LD A, 3                 ; Небольшая задержка (3 кадра)
        CALL delay_frames

        JR main_loop

; Данные сообщений
msg_title:
        DB "ZXSTUDIO Z80 IDE", 0
msg_hint:
        DB "STEP / BREAKPOINT / DUMP", 0

; Подключаемые модули проекта
        INCLUDE "lib/constants.asm"
        INCLUDE "lib/math.asm"
        INCLUDE "gfx/screen.asm"
        INCLUDE "gfx/sprites.asm"

        END start
`,
  },
  {
    id: 'folder-lib',
    name: 'lib',
    type: 'folder',
    parentId: null,
    isOpen: true,
  },
  {
    id: 'file-constants',
    name: 'constants.asm',
    type: 'file',
    parentId: 'folder-lib',
    content: `; Константы архитектуры ZX Spectrum 48K

VRAM_BITMAP     EQU #4000       ; Начало пиксельной области (6144 байт)
VRAM_ATTR       EQU #5800       ; Начало области атрибутов цвета (768 байт)
ROM_FONT        EQU #3D00       ; Шрифт 8x8 в ПЗУ Spectrum
ULA_PORT        EQU #FE         ; Порт бордюра, клавиатуры и бипера

; Цвета бордюра (0..7)
BORDER_BLACK    EQU 0
BORDER_BLUE     EQU 1
BORDER_RED      EQU 2
BORDER_MAGENTA  EQU 3
BORDER_GREEN    EQU 4
BORDER_CYAN     EQU 5
BORDER_YELLOW   EQU 6
BORDER_WHITE    EQU 7
`,
  },
  {
    id: 'file-math',
    name: 'math.asm',
    type: 'file',
    parentId: 'folder-lib',
    content: `; Вспомогательные процедуры задержки и расчёта адреса экрана

; delay_frames: ожидание A кадров (через HALT)
delay_frames:
        OR A
        RET Z
.wait:
        HALT
        DEC A
        JR NZ, .wait
        RET

; calc_vram_addr: переводит знакоместо (B = X 0..31, C = Y 0..23)
; в адрес пикселей HL в формате ZX Spectrum VRAM
calc_vram_addr:
        LD A, C
        AND #18                 ; Треть экрана (Y4, Y3)
        OR #40                  ; База #4000
        LD H, A
        LD A, C
        AND #07                 ; Строка внутри трети (Y2..Y0)
        RRCA
        RRCA
        RRCA                    ; Сдвиг в биты 7..5
        OR B                    ; Добавляем X (0..31)
        LD L, A
        RET

; calc_attr_addr: переводит (B = X, C = Y) -> HL (адрес атрибута #5800..)
calc_attr_addr:
        LD L, C
        LD H, 0
        ADD HL, HL              ; Y * 2
        ADD HL, HL              ; Y * 4
        ADD HL, HL              ; Y * 8
        ADD HL, HL              ; Y * 16
        ADD HL, HL              ; Y * 32
        LD A, L
        OR B                    ; + X
        LD L, A
        LD A, H
        ADD A, #58              ; + #5800
        LD H, A
        RET
`,
  },
  {
    id: 'folder-gfx',
    name: 'gfx',
    type: 'folder',
    parentId: null,
    isOpen: true,
  },
  {
    id: 'file-screen',
    name: 'screen.asm',
    type: 'file',
    parentId: 'folder-gfx',
    content: `; Модуль работы с экраном ZX Spectrum

; set_border: A = цвет бордюра (0..7)
set_border:
        AND #07
        OUT (ULA_PORT), A
        RET

; cls_screen: очищает пиксели и заливает атрибуты чёрным фоном
cls_screen:
        LD HL, VRAM_BITMAP
        LD DE, VRAM_BITMAP + 1
        LD BC, #17FF
        LD (HL), 0
        LDIR

        LD HL, VRAM_ATTR
        LD DE, VRAM_ATTR + 1
        LD BC, #02FF
        LD (HL), #07            ; Белые чернила на чёрном фоне
        LDIR
        RET

; draw_color_bar: цветная радужная полоса в 5-й строке атрибутов
draw_color_bar:
        LD HL, VRAM_ATTR + (5 * 32) + 2
        LD B, 28
        LD A, #41               ; Начинаем с Bright Blue
.bar_loop:
        LD (HL), A
        INC HL
        INC A
        AND #47                 ; Цикл по цветам 1..7 с флагом Bright
        OR #40
        DJNZ .bar_loop
        RET

; print_string: печатает ASCIIZ-строку (HL) по адресу DE с атрибутом B
print_string:
.next_ch:
        LD A, (HL)
        OR A
        RET Z                   ; Конец строки (0)
        PUSH HL
        PUSH DE
        PUSH BC
        CALL print_char
        POP BC
        POP DE
        POP HL
        INC HL
        INC DE
        JR .next_ch

; print_char: A = ASCII код, DE = адрес в VRAM, B = атрибут
print_char:
        PUSH DE
        SUB 32                  ; Смещение от пробела в шрифте #3D00
        LD L, A
        LD H, 0
        ADD HL, HL              ; * 2
        ADD HL, HL              ; * 4
        ADD HL, HL              ; * 8 байт на символ
        LD BC, ROM_FONT
        ADD HL, BC              ; HL -> глиф в ПЗУ

        LD C, 8                 ; 8 линий по вертикали
.row_loop:
        LD A, (HL)
        LD (DE), A
        INC HL
        INC D                   ; Следующая пиксельная линия (+256)
        DEC C
        JR NZ, .row_loop
        POP DE

        ; Вычисляем адрес атрибута для DE
        LD A, D
        AND #18
        RRCA
        RRCA
        RRCA
        OR #58
        LD D, A
        LD A, B
        LD (DE), A
        RET
`,
  },
  {
    id: 'file-sprites',
    name: 'sprites.asm',
    type: 'file',
    parentId: 'folder-gfx',
    content: `; Модуль отрисовки и движения 8x8 спрайта

; move_sprite: обновляет B (X), C (Y) с отскоком от границ
move_sprite:
        LD A, B
        ADD A, D
        LD B, A
        CP 1
        JR Z, .flip_x
        CP 30
        JR NZ, .check_y
.flip_x:
        XOR A
        SUB D
        LD D, A                 ; dX = -dX
.check_y:
        LD A, C
        ADD A, E
        LD C, A
        CP 7
        JR Z, .flip_y
        CP 22
        JR NZ, .done_move
.flip_y:
        XOR A
        SUB E
        LD E, A                 ; dY = -dY
.done_move:
        RET

; erase_sprite: очищает 8x8 байт по координатам (B, C)
erase_sprite:
        CALL calc_vram_addr
        LD A, 8
.erase_loop:
        LD (HL), 0
        INC H
        DEC A
        JR NZ, .erase_loop
        RET

; draw_sprite: рисует спрайт корабля в (B, C)
draw_sprite:
        PUSH BC
        CALL calc_vram_addr
        LD DE, sprite_ship
        LD B, 8
.draw_loop:
        LD A, (DE)
        LD (HL), A
        INC DE
        INC H
        DJNZ .draw_loop

        POP BC
        CALL calc_attr_addr
        LD (HL), #46            ; Ярко-жёлтый спрайт
        RET

sprite_ship:
        DB %00011000
        DB %00111100
        DB %01111110
        DB %11011011
        DB %11111111
        DB %01111110
        DB %00100100
        DB %01000010
`,
  },
];

export const RAINBOW_PROJECT_NODES: ProjectNode[] = [
  {
    id: 'r-main',
    name: 'main.asm',
    type: 'file',
    parentId: null,
    content: `; Эффект бегущей радуги в области атрибутов (#5800)
; Отлично видно изменения памяти в реальном времени в дампе!

        ORG #8000

start:
        DI
        LD SP, #FF40
        XOR A
        OUT (#FE), A            ; Чёрный бордюр

        LD C, 0                 ; Начальный сдвиг цвета

frame_loop:
        LD HL, #5800            ; Начало памяти атрибутов (32x24)
        LD D, 24                ; 24 строки
        LD A, C

row_loop:
        LD B, 32                ; 32 столбца в строке
        LD E, A
col_loop:
        LD A, E
        AND #07                 ; Цвет бумаги 0..7
        RLCA
        RLCA
        RLCA
        OR #40                  ; BRIGHT = 1
        LD (HL), A
        INC HL
        INC E
        DJNZ col_loop

        INC A
        DEC D
        JR NZ, row_loop

        INC C                   ; Сдвигаем радугу на следующем кадре
        CALL wait_delay
        JR frame_loop

wait_delay:
        LD BC, #0600
.d_loop:
        DEC BC
        LD A, B
        OR C
        JR NZ, .d_loop
        RET

        END start
`,
  },
];

export const EMPTY_PROJECT_NODES: ProjectNode[] = [
  {
    id: 'e-main',
    name: 'main.asm',
    type: 'file',
    parentId: null,
    content: `; Минимальный шаблон ZX Spectrum 48K

        ORG #8000

start:
        LD A, 2                 ; Красный бордюр
        OUT (#FE), A

        LD HL, #5800            ; Первая ячейка атрибутов
        LD (HL), #46            ; Ярко-жёлтый цвет

        HALT                    ; Остановка процессора
`,
  },
];

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  { id: 'demo-multi', name: 'Спрайт и модули (Многофайловый)', nodes: DEMO_PROJECT_NODES },
  { id: 'rainbow', name: 'Радуга атрибутов (#5800)', nodes: RAINBOW_PROJECT_NODES },
  { id: 'empty', name: 'Пустой шаблон', nodes: EMPTY_PROJECT_NODES },
];

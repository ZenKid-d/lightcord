# Установка Liquid Glass в LightCord (спайк L — разрешён лидом)

Источник: https://liquidglass.onemorethink.dev (llms.txt + docs/installation.md) и
репозиторий https://github.com/bilalgursen/liquid-glass (MIT).

## Требования библиотеки

- React 19
- Tailwind CSS v4 (`@tailwindcss/vite`, `@import 'tailwindcss'`)
- Алиас `@/` на папку `src/`

## Как установлено здесь (fallback-путь, дословно)

shadcn CLI в этой среде не применился напрямую, поэтому компоненты скопированы
дословно из репозитория:

```
src/components/liquid-glass/   ←  github.com/bilalgursen/liquid-glass/src/components/liquid-glass/
```

Движок/шейдеры НЕ переписывались и НЕ «упрощались» — константы как в оригинале.
Альтернатива для чистой установки:

```
npx shadcn@4.24.1 add https://liquidglass.onemorethink.dev/r/liquid-glass.json
```

(пин версии обязателен, `@latest` запрещён документацией библиотеки.)

## Зависимости

- `@ui-sdk/core`, `@ui-sdk/react` (GlassButton, GlassTabs, GlassInput*, GlassDialog*,
  GlassSelect, GlassSearch, Switch, Checkbox и др. берут поведение оттуда)
- `three` — по llms.txt нужен компонентам из `controls/` (RangeSlider, Switch, Checkbox);
  в скопированной версии импортов `three` в этих файлах нет, поэтому зависимость не добавлена
  (проверено grep по папке). Если появятся компоненты с WebGL-трех — добавить `npm i three`.

## Кастомизация

Только документированными props и классами (`className`, `bg-*`, `text-*`, `--glass-tint`).
Свои URL/примеры с демо не переносятся: все тексты интерфейса — наши, на русском.

## Проверка

`npm run build` в `frontend/` проходит с этими компонентами (GlassButton, GlassTabs,
GlassInput, GlassDialog, GlassToaster минимум). CSS-fallback при недоступном WebGL2 —
внутри библиотеки (engine сам деградирует до CSS).

Примечание: `GlassInput` в barrel не экспортируется — импортируется из
`@/components/liquid-glass/glass-input` напрямую (см. `src/ui.tsx`). `GlassDialog*`,
`GlassSearch`, `GlassSelect` — аналогично из своих файлов.

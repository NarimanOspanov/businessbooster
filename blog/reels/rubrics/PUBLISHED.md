# Рубрики @nariman_ovv — пробные рилсы (trial, SS_PERFORMANCE)

Сборка: `src/build.py <id>` (варианты в `src/variants.py`, запись сайта — `src/web.js`), подписи — `out/captions.json`,
выкладка — `node src/pubseq.js <мин> <id…>`. Дубли суфлёра — `src/raw/` (не в git).

Раскладки: `face` — голова на весь экран с наездами; `split` — сайт сверху, голова снизу; `pip` — сайт на весь экран,
голова в круге снизу по центру (не справа снизу — кнопки Instagram); `alt` — сцены чередуются: сайт / голова.

| дата | id | тема | раскладка | хук | CTA |
|---|---|---|---|---|---|
| 18.12 15:55 | sk_A | Стажировки без опыта (гид) | split | «Нет опыта? Вот куда тебя возьмут…» | 202 |
| 18.12 ~16:30 | st1_A | Стажировки №1 UNFPA | pip | «Осталось меньше двух недель…» | 1 |
| 18.12 ~16:30 | nu1_A | Необычная удалёнка №101 WoW | alt | «Тебе заплатят за то, что ты играешь в Warcraft» | 101 |
| 18.12 ~16:30 | st2_A | Стажировки №2 MLH | face | «Стажировка стартует через месяц…» | 2 |

Правило: BI Group — без суммы (в sk_3 вырезано «160 тысяч тенге на руки», хук skh №3 не используем).

## 18.12, ~17:00 — стажировки №3–10 (все сразу, по просьбе)

| id | тема | раскладка | ссылка |
|---|---|---|---|
| st3_A | №3 CERN | split | https://www.instagram.com/reel/DhFuimgu8pP/ |
| st4_A | №4 Outreachy | pip | https://www.instagram.com/reel/DhFun0IPfLT/ |
| st5_A | №5 MPI | alt | https://www.instagram.com/reel/DhFuu8_Tuaz/ |
| st6_A | №6 Всемирный банк | face | https://www.instagram.com/reel/DhFu1tRS8js/ |
| st7_A | №7 LFX | split | https://www.instagram.com/reel/DhFu6y-BFkS/ |
| st8_A | №8 Summer of Bitcoin | alt | https://www.instagram.com/reel/DhFvAXnKDoJ/ |
| st9_A | №9 GSoC | pip | https://www.instagram.com/reel/DhFvGGzN8Mt/ |
| st10_A | №10 Blue Book | split | https://www.instagram.com/reel/DhFvReMx5FZ/ |

st8: в дубле оговорка «цифру семь» — голос CTA заглушён (`mute`), «Напиши 8» только плашкой. Для перезаписи — сказать «восемь».
Итого 18.12 — 12 трайлов за день (выше обычных 4–6): смотреть, не просели ли охваты последних.

## 19.12 — B-варианты, «4 сайта» и перезалив нулевых (один планировщик pubat.js, шаг 25–60 мин)
- 10:00 sk_B — https://www.instagram.com/reel/DhHhw1kN2KV/ · 12:30 nu1_B — https://www.instagram.com/reel/DhHy6pSCYbq/
- 13:10 si_A «Ищешь удалёнку на hh?» (pip, дубли sites4/src sith1+sit2, слово ВАКАНСИИ → гид NVK) — https://www.instagram.com/reel/DhH3l0AhScs/
- далее: st5_B 13:35, st7_B 14:00, st3_B 14:25, st6_B 14:50, st8_B 15:15;
  перезалив нулей (uniq.py seed 19, out/re_*): re_ruT 16:30, re_ru3B 17:30, re_kkC 18:30, re_outG 19:30, re_ruB 20.12 12:00;
  si_B (split, «4 сайта, только удалёнка») 20.12 10:00, si_C (alt, «Сохрани») 21.12 10:00.
Почему нули 11–18.12: одинаковое тело с соседним роликом в пределах часа → «похоже на ранее опубликованное».

## @remotelife_kz (IG_ACC=remotelife)
Пробные ролики недоступны: Instagram требует 1000+ подписчиков (ошибка 2207081). Пока публикуем обычными роликами в ленту.
- 19.12 ~16:25 rl_F — точная копия хита Outreachy F (файл, хук и подпись без изменений), в ленту — https://www.instagram.com/reel/DhIOTSKqX_U/ — проверка, режет ли Instagram копию с другого аккаунта

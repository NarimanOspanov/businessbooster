# Страница openschool.work/startups/ из data/programs.json (python build.py)
import json, html, os
D = json.load(open(os.path.join(os.path.dirname(__file__), 'data', 'programs.json'), encoding='utf-8'))
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'startups', 'index.html')
e = lambda s: html.escape(str(s or ''))

def link(name, url):
    return f'<a href="{e(url)}" target="_blank" rel="noopener">{e(name)}</a>' if url else e(name)

open_now = ''.join(f'<li class="card"><div class="dl">{e(x.get("deadline"))}</div><h3>{link(x["name"], x.get("url"))}</h3><p>{e(x.get("what"))}</p><div class="meta">{e(x.get("where"))}</div></li>' for x in D['open_now'])
kz = ''.join(f'<li class="card"><div class="tag">{e(x.get("type"))}</div><h3>{link(x["name"], x.get("url"))}</h3><p>{e(x.get("what"))}</p><div class="meta">{e(x.get("when"))}</div></li>' for x in D['kz'])
perks = ''.join(f'<li class="card"><h3>{link(x["name"], x.get("url"))}</h3><p><b>{e(x.get("what"))}</b></p><div class="meta">{e(x.get("who"))}</div></li>' for x in D['perks'])
KZL = {'yes': 'из Казахстана', 'move': 'нужен переезд', 'no': 'только местные', 'unclear': 'уточнить'}
STL = {'active': '', 'unclear': 'статус неясен', 'paused': 'на паузе', 'closed': 'закрыт'}
top = sorted(D['top'], key=lambda x: ({'active': 0, 'unclear': 1, 'paused': 2, 'closed': 3}.get(x.get('status'), 1), x.get('rank', 999)))
rows = ''.join(
    f'<li class="card acc" data-kz="{e(x.get("kz"))}" data-st="{e(x.get("status"))}" data-q="{e((x.get("name","")+" "+x.get("focus","")+" "+x.get("format","")).lower())}">'
    f'<div class="hd"><h3>{link(x["name"], x.get("url"))}</h3><span class="pill kz-{e(x.get("kz"))}">{KZL.get(x.get("kz"), "уточнить")}</span>'
    + (f'<span class="pill st">{STL[x["status"]]}</span>' if STL.get(x.get('status')) else '') + '</div>'
    f'<div class="deal">{e(x.get("deal"))}</div>'
    f'<div class="meta">{e(" · ".join(v for v in [x.get("format"), x.get("focus"), ("взнос: " + x["fee"]) if x.get("fee") and x.get("fee") not in ("нет", "бесплатно") else ""] if v))}</div>'
    f'<div class="meta"><b>Дедлайн:</b> {e(x.get("deadline"))}</div>'
    + (f'<p>{e(x.get("note"))}</p>' if x.get('note') else '') + '</li>' for x in top)
n_act = sum(1 for x in D['top'] if x.get('status') == 'active')
n_kz = sum(1 for x in D['top'] if x.get('kz') == 'yes' and x.get('status') == 'active')

page = f'''<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Программы для стартапов: акселераторы, фонды, гранты, кредиты — 2026</title>
<meta name="description" content="Больше 100 программ для стартапов: акселераторы, венчурные фонды, гранты и бесплатные кредиты. Сколько дают, какую долю берут, дедлайны и можно ли подать из Казахстана.">
<meta property="og:title" content="Программы для стартапов — подборка {e(D['updated'])}"><meta property="og:description" content="Акселераторы, фонды, гранты и кредиты: сколько дают, дедлайны, можно ли подать из Казахстана.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;700;800&family=JetBrains+Mono:wght@500&display=swap">
<style>
:root{{--bg:#fbfbfd;--surface:#fff;--line:#e6e4ee;--fg:#17151c;--muted:#6b6776;--accent:#2f6fde;--accent-soft:#e4edfc;--ok:#1d8a4e;--warn:#b26a00;--no:#8a8796;
  --display:"Onest",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,monospace;color-scheme:light}}
@media (prefers-color-scheme:dark){{:root{{--bg:#121117;--surface:#1b1a22;--line:#2c2a36;--fg:#f1eff6;--muted:#a19dad;--accent:#7aa7f5;--accent-soft:#1e2a44;--ok:#4cc483;--warn:#e2a54a;--no:#8a8796;color-scheme:dark}}}}
*{{box-sizing:border-box}}
body{{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 var(--display);padding:28px max(16px,env(safe-area-inset-left,0px)) 64px}}
.wrap{{max-width:820px;margin:0 auto}}a{{color:var(--accent)}}
.kick{{font:500 13px var(--mono);color:var(--muted);letter-spacing:.04em;text-transform:uppercase}}
h1{{font:800 clamp(30px,6vw,48px)/1.05 var(--display);letter-spacing:-.02em;margin:8px 0 0;text-wrap:balance}}h1 em{{font-style:normal;color:var(--accent)}}
.sub{{color:var(--muted);font-size:17px;margin:12px 0 0}}
h2{{font:700 24px/1.2 var(--display);margin:40px 0 6px}}.h2sub{{color:var(--muted);margin:0 0 12px;font-size:15px}}
h3{{font:700 17px/1.3 var(--display);margin:0}}h3 a{{color:var(--fg);text-decoration:none}}h3 a:after{{content:" ↗";color:var(--accent);font-size:.85em}}
.toc{{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0;padding:0;list-style:none}}.toc a{{display:block;padding:8px 12px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--fg);font-size:15px;background:var(--surface)}}
ul.grid{{list-style:none;margin:0;padding:0;display:grid;gap:10px}}
.card{{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:14px 16px}}
.card p{{margin:6px 0 0;font-size:15px}}.meta{{color:var(--muted);font-size:14px;margin-top:4px}}
.dl{{font:600 13px var(--mono);color:var(--accent);margin-bottom:4px}}.tag{{font:500 12px var(--mono);color:var(--muted);text-transform:uppercase;margin-bottom:4px}}
.hd{{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}}.deal{{font-weight:700;margin-top:6px}}
.pill{{font:600 12px var(--display);padding:3px 8px;border-radius:999px;border:1px solid currentColor}}
.kz-yes{{color:var(--ok)}}.kz-move{{color:var(--warn)}}.kz-no,.kz-unclear,.st{{color:var(--no)}}
.filters{{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 14px}}.filters button{{font:600 14px var(--display);padding:8px 12px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}}
.filters button.on{{background:var(--accent);border-color:var(--accent);color:#fff}}
input[type=search]{{width:100%;font:16px var(--display);padding:11px 14px;border-radius:12px;border:1px solid var(--line);background:var(--surface);color:var(--fg);margin-bottom:10px}}
.box{{background:var(--accent-soft);border-radius:16px;padding:16px;margin-top:14px;font-size:15px}}.box ol{{margin:6px 0 0;padding-left:20px}}
footer{{margin-top:44px;color:var(--muted);font-size:14px}}
</style></head><body><div class="wrap">
<div class="kick">Open School · подборка от @nariman_ovv</div>
<h1>Программы для <em>стартапов</em></h1>
<p class="sub">Акселераторы, фонды, гранты и бесплатные кредиты. По каждой программе: сколько дают, какую долю берут, когда дедлайн и можно ли подать из Казахстана. Проверено {e(D['updated'])}.</p>
<ul class="toc"><li><a href="#open">Открыто сейчас</a></li><li><a href="#kz">Казахстан</a></li><li><a href="#perks">Бесплатные кредиты</a></li><li><a href="#top">Топ-100 акселераторов</a></li><li><a href="#f6s">Как искать самому</a></li></ul>

<h2 id="open">Открыто сейчас</h2><p class="h2sub">Ближайшие дедлайны — сначала самые срочные.</p>
<ul class="grid">{open_now}</ul>

<h2 id="kz">Казахстан и Центральная Азия</h2><p class="h2sub">Госпрограммы, фонды и ангелы, которые реально работают в 2026 году.</p>
<ul class="grid">{kz}</ul>

<h2 id="perks">Бесплатные кредиты на серверы, ИИ и сервисы</h2><p class="h2sub">Большие суммы «до $100K» дают только с инвестором или акселератором. Ниже — сколько реально получить.</p>
<ul class="grid">{perks}</ul>

<h2 id="top">Топ-100 акселераторов мира</h2><p class="h2sub">Список 2023 года, проверенный заново: {n_act} работают, {n_kz} из них можно пройти, не переезжая. Закрытые и неясные — внизу.</p>
<input type="search" id="q" placeholder="Поиск: AI, финтех, онлайн, Лондон…">
<div class="filters" id="f"><button data-f="all" class="on">Все</button><button data-f="yes">Можно из Казахстана</button><button data-f="move">С переездом</button><button data-f="active">Только работающие</button></div>
<ul class="grid" id="list">{rows}</ul>

<h2 id="f6s">Как искать программы самому</h2>
<div class="box"><b>F6S — самая большая база программ (15 000+).</b><ol>
<li>Зайди на <a href="https://www.f6s.com/programs" target="_blank" rel="noopener">f6s.com/programs</a> и войди через Google.</li>
<li>Фильтр <b>Type → Accelerator/Program</b>, вкладка <b>Open Now</b> — только открытый приём, по дедлайну.</li>
<li>В <b>Location</b> выбери Kazakhstan или Online, в <b>Investment</b> — нужную сумму.</li>
<li>Заполни профиль стартапа один раз — дальше подаёшься в один клик.</li></ol></div>

<footer>Данные проверены {e(D['updated'])} по официальным сайтам программ; условия меняются — перед подачей открой сайт программы. Подборка — <a href="https://instagram.com/nariman_ovv">@nariman_ovv</a>.</footer>
</div>
<script>
const L=[...document.querySelectorAll('#list .acc')];let F='all';
function apply(){{const q=document.getElementById('q').value.trim().toLowerCase();L.forEach(el=>{{const ok=(F==='all'||(F==='active'?el.dataset.st==='active':el.dataset.kz===F&&el.dataset.st==='active'))&&(!q||el.dataset.q.includes(q)||el.innerText.toLowerCase().includes(q));el.style.display=ok?'':'none';}});}}
document.getElementById('f').onclick=ev=>{{const b=ev.target.closest('button');if(!b)return;F=b.dataset.f;document.querySelectorAll('#f button').forEach(x=>x.classList.toggle('on',x===b));apply();}};
document.getElementById('q').oninput=apply;
</script></body></html>'''
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w', encoding='utf-8').write(page)
print('ok', OUT, len(page))

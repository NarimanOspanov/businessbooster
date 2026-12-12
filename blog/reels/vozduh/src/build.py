# «Воздуханство» (11.12.2026): дубль IMG_3098 без голоса, под ветер (ElevenLabs SFX), сверху тема-«совет». python build.py → ../vozduh_{A,B,C}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SS, DUR = 0.8, 10.0
import sys
D = '{\\c&H0022CCF5&\\fs50}Он на первом свидании:{\\r}\\N'  # жёлтая строка-заход над цитатой
V = {'A': 'Как накопить на квартиру за 1 год\\Nс зарплатой 200 тысяч',
     'B': 'Как привлечь $300 000 инвестиций,\\Nесли у тебя только идея',
     'C': 'Как выйти на пассивный доход\\N1 млн ₸ в месяц',
     'D': 'Как накопить на первоначалку за 1 год\\Nпри зарплате 250 тысяч',
     'E': 'Как закрыть все кредиты\\Nза 3 месяца',
     'F': 'Как жить на 50 000 ₸ в месяц\\nи ни в чём себе не отказывать'.replace('\\n','\\N'),
     'G': 'Как заработать первый миллион\\Nбез вложений',
     'H': 'Как зарабатывать в долларах\\Nбез опыта и английского',
     'I': 'Как просыпаться в 5 утра\\Nи любить это',
     # 12.12.2026: воздуханы-стартаперы глазами девушки — «он на первом свидании: …», чтобы подруги пересылали друг другу
     'J': D + '«Я не безработный —\\Nу меня стартап»',
     'K': D + '«Капитализация $10 млн,\\Nприбыли пока нет»',
     'L': D + '«Скоро зайдут инвестиции,\\Nи мы станем единорогом»',
     'M': D + '«Это как Uber,\\Nтолько для …»',
     'N': D + '«Я CEO»\\N(ИП открыл вчера)',
     'O': D + '«Через год куплю тебе Tesla.\\NСейчас раунд закроем»',
     # 12.12.2026: крипто-воздуханы / P2P-шники на свидании
     'P': D + '«Оплатишь сегодня?\\NУ меня карту заблокировали»',
     'Q': D + '«Деньги есть,\\Nпросто жду вывод с биржи»',
     'R': D + '«Я не безработный —\\Nя P2P-арбитражник»',
     'S': D + '«Сейчас в просадке,\\Nно скоро иксы»',
     'T': D + '«Закинул всё в мемкоин.\\NЧерез месяц — Дубай»',
     'U': D + '«Это не скам.\\NЭто арбитраж»',
     # «тема ЖБ» — железобетонная схема
     'V': D + '«Есть тема — ЖБ.\\NОкупаемость 3 месяца»',
     'W': D + '«Тема ЖБ, окупаемость 3 месяца.\\NВойдёшь в долю?»',
     # ставочники-фантазёры: экспресс, инсайт, вторая лига, крикет, собачьи бега
     'X': D + '«Есть инсайт на крикет.\\NИндия, вторая лига»',
     'Y': D + '«Экспресс на 15 событий.\\NОдин матч не зашёл»',
     'Z': D + '«Это не ставки.\\NЭто инвестиции в спорт»',
     'BA': D + '«Есть договорняк\\Nв третьей лиге Вьетнама»',
     'BB': D + '«Собачьи бега —\\Nтам всё просчитано»'}
if len(sys.argv) > 1: V = {k: V[k] for k in sys.argv[1:]}
os.makedirs('tmp', exist_ok=True)
if not os.path.exists('tmp/v.mp4'):
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(SS), '-t', str(DUR), '-i', 'take.mov', '-map', '0:v:0', '-vf',
        'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,eq=brightness=0.03:saturation=1.05,fps=30',
        '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', 'tmp/v.mp4'], check=True)
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: T,Arial,56,&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,-1,0,0,0,100,100,0,0,1,2.5,2,5,40,40,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for k, t in V.items():
    open(f'tmp/{k}.ass', 'w', encoding='utf-8').write(HEAD + f'Dialogue: 0,0:00:00.00,0:00:{DUR:05.2f},T,,0,0,0,,{{\\pos(540,1180)}}{t}\n')
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', 'tmp/v.mp4', '-stream_loop', '-1', '-i', 'wind_orig.m4a', '-filter_complex',
        f"[0:v]subtitles=tmp/{k}.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p[v];[1:a]atrim=0:{DUR},anull,afade=t=in:d=0.3,afade=t=out:st={DUR-0.4}:d=0.4,aresample=48000,aformat=channel_layouts=stereo[a]",
        '-map', '[v]', '-map', '[a]', '-t', str(DUR), '-c:v', 'libx264', '-crf', '19', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', f'../vozduh_{k}.mp4'], check=True)
    print('ok', k)

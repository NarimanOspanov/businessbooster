# 12.12.2026: перевыпуск рилса «Гранты» (ru) — первые 3 с сверху фото (деньги, ноутбук, term sheet; Higgsfield) с крупным заголовком.
# python trial2.py → ../trial/g2kk_t{E,F}.mp4
import subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC, IMG, HOOK = '../grant2_v1.mp4', 'img_money.png', 3.0
V = {'E': (1.00, '$300 000', 'привлёк на свой стартап'), 'F': (1.06, 'ГРАНТЫ + ИНВЕСТИЦИИ', '$300 000 привлёк — список и гайд')}
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Big,Segoe UI Black,{big},&H0022CCF5,&H0022CCF5,&H00000000,&H64000000,0,0,0,0,100,100,1,0,1,7,4,5,40,40,0,1
Style: Sm,Arial,54,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,5,3,5,40,40,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for k, (sp, big, sm) in V.items():
    end = HOOK / sp
    e = f'0:00:{end:05.2f}'
    ass = HEAD.replace('{big}', '150' if len(big) < 10 else '92') + \
        f'Dialogue: 1,0:00:00.00,{e},Big,,0,0,0,,{{\\pos(540,330)\\fad(0,250)\\fscx70\\fscy70\\t(0,350,\\fscx100\\fscy100)}}{big}\n' + \
        f'Dialogue: 1,0:00:00.15,{e},Sm,,0,0,0,,{{\\pos(540,470)\\fad(150,200)}}{sm}\n'
    open(f'../trial/{k}.ass', 'w', encoding='utf-8').write(ass)
    fc = (f"[1:v]scale=1240:-2,crop=1080:740:x='80*t/{end:.2f}':y='60-30*t/{end:.2f}',eq=brightness=-0.12,drawbox=x=0:y=230:w=1080:h=310:color=black@0.55:t=fill,format=yuva420p,"
          f"fade=t=out:st={end-0.25:.2f}:d=0.25:alpha=1[img];"
          f"[0:v]setpts=PTS/{sp}[base];[base][img]overlay=0:0:enable='lte(t,{end:.2f})':shortest=0:eof_action=pass,"
          f"subtitles=../trial/{k}.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p[v];[0:a]atempo={sp}[a]")
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-loop', '1', '-t', f'{end+0.1:.2f}', '-framerate', '30', '-i', IMG,
                    '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
                    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', f'../trial/g2_t{k}.mp4'], check=True)
    print('ok', k)

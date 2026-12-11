# Мем «показываю маме проекты, навайбкоженные с Claude» (11.12.2026): часть 1 — Нариман за ноутбуком (IMG_3082),
# часть 2 — кадр с актёром из референса (английская надпись стёрта delogo), звук — из референса. python build.py → ../vibe34_{A,B,C}.mp4
import subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
CUT, TOTAL = 4.8333, 8.26
V = {
  'A': ('«Показываю маме проекты, которые\\Nнавайбкодил за выходные с Claude»', 'мама, которая\\Nждёт внуков'),
  'B': ('«Мне 34. Показываю родителям стартап,\\Nкоторый навайбкодил с Claude»', 'родители, которые\\Nждут внуков'),
  'C': ('«Показываю родственникам стартап,\\Nкоторый навайбкодил за выходные»', 'родственники:\\N«а когда женишься?»'),
}
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: T1,Arial,50,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2.5,2,5,40,40,0,1
Style: T2,Arial,58,&H00F2F2F2,&H00F2F2F2,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,1.5,2,5,40,40,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
def ts(t): return f'0:00:{t:05.2f}'
for k, (a, b) in V.items():
    open(f'tmp/{k}.ass', 'w', encoding='utf-8').write(HEAD +
        f'Dialogue: 0,{ts(0)},{ts(CUT)},T1,,0,0,0,,{{\\pos(540,1215)}}{a}\n' +
        f'Dialogue: 0,{ts(CUT)},{ts(TOTAL)},T2,,0,0,0,,{{\\pos(540,1118)}}{b}\n')
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', 'tmp/p1.mp4', '-i', 'tmp/p2.mp4', '-i', 'ref.mp4', '-filter_complex',
        f"[0:v]setsar=1[a];[1:v]setsar=1[b];[a][b]concat=n=2:v=1:a=0,subtitles=tmp/{k}.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p[v];[2:a]aresample=48000,aformat=channel_layouts=stereo[au]",
        '-map', '[v]', '-map', '[au]', '-t', str(TOTAL), '-c:v', 'libx264', '-crf', '19', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k',
        '-movflags', '+faststart', f'../vibe34_{k}.mp4'], check=True)
    print('ok', k)

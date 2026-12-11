# «Каждое утро …» (11.12.2026): исходник DghJXzgRsSR (сон → нокдаун на ринге), текст в чёрной шапке заменён. python build.py [ключи] → ../utro_<k>.mp4
import subprocess, sys
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
V = {'A': 'ИММИГРАНТА', 'B': 'ГОССЛУЖАЩЕГО', 'C': 'КОГДА ИЩЕШЬ РАБОТУ', 'D': 'ФРИЛАНСЕРА', 'E': 'ВАЙБКОДЕРА', 'F': 'ИПОТЕЧНИКА'}
if len(sys.argv) > 1: V = {k: V[k] for k in sys.argv[1:]}
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: W,Segoe UI Black,50,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,1,0,1,0,0,5,30,30,0,1
Style: Y,Segoe UI Black,50,&H0022CCF5,&H0022CCF5,&H00000000,&H00000000,0,0,0,0,100,100,1,0,1,0,0,5,30,30,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for k, t in V.items():
    open(f'tmp_{k}.ass', 'w', encoding='utf-8').write(HEAD +
        'Dialogue: 0,0:00:00.00,0:00:30.00,W,,0,0,0,,{\\pos(540,368)}КАЖДОЕ УТРО\n' +
        f'Dialogue: 0,0:00:00.00,0:00:30.00,Y,,0,0,0,,{{\\pos(540,424)}}{t}\n')
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', 'orig.mp4', '-vf',
        f"scale=1080:1920:flags=lanczos,drawbox=x=0:y=320:w=1080:h=150:color=black@1:t=fill,subtitles=tmp_{k}.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p",
        '-c:v', 'libx264', '-crf', '19', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', f'../utro_{k}.mp4'], check=True)
    print('ok', k)

# Варианты grant2_v1 для пробных рилсов (11.12.2026): скорость/кадр/заголовок первых 3 с + полоска ключевых слов внизу.
# python trial.py → ../trial/g2_t{A..D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = '../grant2_v1.mp4'
os.makedirs('../trial', exist_ok=True)
KEYS = 'гранты · стартап · инвестиции · акселератор · венчурные фонды · Astana Hub · Microsoft for Startups · Google for Startups · Казахстан'
V = {  # id: (скорость, зум, заголовок на первые 3 с)
    'A': (1.00, 1.00, None),                                         # как есть
    'B': (1.08, 1.04, None),                                         # быстрее, кадр крупнее
    'C': (1.00, 1.00, 'Где взять деньги\\Nна свой стартап'),           # вопрос-заголовок
    'D': (1.10, 1.00, 'Список грантов и фондов\\Nдля стартапа'),       # быстрее + что получишь
}
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Arial,62,&H00111111,&H00111111,&H003FD2FF,&H003FD2FF,-1,0,0,0,100,100,0,0,3,16,0,8,60,60,790,1
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for k, (sp, z, title) in V.items():
    ev = ['Dialogue: 0,0:00:00.00,0:05:00.00,Keys,,0,0,0,,' + KEYS]
    if title: ev.append(f'Dialogue: 1,0:00:00.00,0:00:03.00,Title,,0,0,0,,{{\\fad(0,250)}}{title}')
    open(f'../trial/{k}.ass', 'w', encoding='utf-8').write(HEAD + '\n'.join(ev) + '\n')
    vf = []
    if z != 1: vf.append(f'scale=iw*{z}:ih*{z},crop=1080:1920')
    if sp != 1: vf.append(f'setpts=PTS/{sp}')
    vf.append(f'subtitles=../trial/{k}.ass:fontsdir=C\\\\:/Windows/Fonts')
    af = [f'atempo={sp}'] if sp != 1 else ['anull']
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-vf', ','.join(vf), '-af', ','.join(af),
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'../trial/g2_t{k}.mp4'], check=True)
    print('ok', k)

# Варианты claude_start_v3 для пробных рилсов: разные первые секунды + полоска ключевых слов внизу (под интерфейсом Instagram).
# python trial.py → ../trial/cs_t{B,C,D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = '../claude_start_v3.mp4'
os.makedirs('../trial', exist_ok=True)
KEYS = 'Claude · Клод · нейросеть · ИИ · искусственный интеллект · Anthropic · промпты · продуктивность · ChatGPT альтернатива · AI агент'
# id: (список кусков [начало, конец|None], скорость, зум)
V = {
    'B': ([(5.38, None)], 1.00, 1.00),                    # сразу «Вот как освоить его за выходные»
    'C': ([(63.77, 70.25), (5.38, None)], 1.00, 1.00),    # тизер «Самое крутое — это расписание…» → ролик
    'D': ([(0.0, None)], 1.10, 1.05),                     # весь ролик быстрее и крупнее
}
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for k, (parts, sp, z) in V.items():
    open(f'../trial/{k}.ass', 'w', encoding='utf-8').write(HEAD + 'Dialogue: 0,0:00:00.00,0:05:00.00,Keys,,0,0,0,,' + KEYS + '\n')
    fc = ''
    for i, (a, b) in enumerate(parts):
        tr = f'start={a}' + (f':end={b}' if b else '')
        fc += f'[0:v]trim={tr},setpts=PTS-STARTPTS[v{i}];[0:a]atrim={tr},asetpts=PTS-STARTPTS,afade=t=in:d=0.03[a{i}];'
    fc += ''.join(f'[v{i}][a{i}]' for i in range(len(parts))) + f'concat=n={len(parts)}:v=1:a=1[cv][ca];'
    post = []
    if z != 1: post.append(f'scale=iw*{z}:ih*{z},crop=1080:1920')
    if sp != 1: post.append(f'setpts=PTS/{sp}')
    post.append(f'subtitles=../trial/{k}.ass:fontsdir=C\\\\:/Windows/Fonts')
    fc += '[cv]' + ','.join(post) + '[v];[ca]' + (f'atempo={sp}' if sp != 1 else 'anull') + '[a]'
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'../trial/cs_t{k}.mp4'], check=True)
    print('ok', k)

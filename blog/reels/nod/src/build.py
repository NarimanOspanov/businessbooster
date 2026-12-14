# Рилс «О мой бэкхенд» по референсу ref.mp4: склейка клипов IMG_*.mov под музыку референса. python build.py → ../o_moy_backhand.mp4
import subprocess, sys
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
# (клип, старт, длительность) — тайминг как в референсе
# склейки совпадают со склейками референса (по музыке): легенды берём из ref.mp4 как есть.
# (клип, старт в исходнике, длительность на экране, скорость, кроп-зум (z, cx, cy) или None)
# схема на каждого: Нариман оборачивается → игрок смотрит и кивает → Нариман кивает в ответ.
# Кивки найдены по трекингу лица (провал головы вниз и обратно): 3147 ~4.0 и ~6.5, 3148 ~2.0
CUTS = [('3120', 2.4, 1.5, 1, None),     # Ермек бьёт
        ('3135', 14.6, 1.2, 1, None),     # Нариман выходит под бэкхенд (без паузы)
        ('3138', 0.5, 1.0, 1, None),      # хват от первого лица
        ('3139', 1.5, 1.0, 1, None),      # замах
        ('3148', 0.0, 0.9, 1, None),      # оборачиваюсь
        ('ref', 6.63, 1.5, 1, None),      # Федерер кивает
        ('3147', 3.5, 1.125, 1, None),      # киваю в ответ
        ('3148', 4.8, 0.8, 1, None),      # смотрю (без замаха)
        ('ref', 10.0, 1.8, 1, None),      # Вавринка кивает
        ('3147', 6.05, 1.15, 1, None),     # киваю в ответ, голову не поворачиваю
        ('3148', 2.8, 0.7, 1, None),      # перевожу взгляд на Ермека
        ('3123', 0.9, 1.5, 1, None),      # Ермек кивает
        ('3148', 3.6, 1.6, 1, None),      # киваю ему (смотрю в его сторону)
        ('3153', 2.55, 1.475, 1, (1.7, 0.55, 0.47))]  # бью мимо, мяч улетает; контакт (src 2.95) = удар в музыке 16.175
# python build.py [текст] [файл] — варианты с другим хуком; \N — перенос строки
TEXT = sys.argv[1] if len(sys.argv) > 1 else 'О мой бэкхенд'
OUT = sys.argv[2] if len(sys.argv) > 2 else '../o_moy_backhand.mp4'
# третий аргумент — размер шрифта для длинного хука (тогда без растяжки по ширине)
FS, SX = (int(sys.argv[3]), 100) if len(sys.argv) > 3 else (104, 122)
open('t.ass', 'w', encoding='utf-8').write(f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: T,Arial,{FS},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,{SX},100,0,0,3,36,0,8,20,20,368,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:01:00.00,T,,0,0,0,,{TEXT}
""")
inp, fl = [], []
for i, (c, ss, d, sp, zc) in enumerate(CUTS):
    inp += ['-ss', str(ss), '-t', f'{d * sp + 0.1:.3f}', '-i', ('ref.mp4' if c == 'ref' else f'IMG_{c}.mov')]
    f = f'[{i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920'
    if zc:
        z, cx, cy = zc; w, h = round(1080 / z / 2) * 2, round(1920 / z / 2) * 2
        f += f',crop={w}:{h}:{1080 * cx - w / 2:.0f}:{1920 * cy - h / 2:.0f},scale=1080:1920:flags=lanczos'
    if sp != 1: f += f',setpts=PTS/{sp},minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:vsbmc=1'
    f += f',fps=30,trim=duration={d},setpts=PTS-STARTPTS,setsar=1[v{i}]'
    fl.append(f)
n = len(CUTS)
fl.append(''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0,subtitles=t.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p[v]')
total = sum(c[2] for c in CUTS)
subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *inp, '-i', 'ref.mp4', '-filter_complex', ';'.join(fl),
                '-map', '[v]', '-map', f'{n}:a', '-t', f'{total:.2f}', '-c:v', 'libx264', '-crf', '20', '-preset', 'medium',
                '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', OUT], check=True)
print('ok', total)

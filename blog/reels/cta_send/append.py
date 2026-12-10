# Пробная версия старого рилса: новое начало (с секунды ss, заголовок на 3 с) + концовка «Отправляй другу» (send.mp4, дубль IMG_3076).
# python append.py <src.mp4> <out.mp4> <ss> "<заголовок с \N>" "<ключи внизу>"
import subprocess, sys, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
src, out, ss, title, keys = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4], sys.argv[5]
D = float(subprocess.run([FF, '-i', src], capture_output=True, text=True).stderr.split('Duration: ')[1].split(',')[0].split(':')[-1]) - ss
HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Arial,66,&H00FFFFFF,&H00FFFFFF,&H00E04A1E,&H00E04A1E,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,150,1
Style: Send,Arial,110,&H0000D7FF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,9,0,8,40,40,330,1
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
def ts(t): return f'0:{int(t // 60):02d}:{t % 60:05.2f}'
ev = [f'Dialogue: 1,{ts(0)},{ts(3)},Title,,0,0,0,,{{\\fad(0,250)}}{title}',
      f'Dialogue: 2,{ts(D)},{ts(D + 3)},Send,,0,0,0,,{{\\fad(80,0)\\t(0,160,\\fscx115\\fscy115)\\t(160,320,\\fscx100\\fscy100)}}Отправь другу',
      f'Dialogue: 0,{ts(0)},{ts(D + 3)},Keys,,0,0,0,,{keys}']
ass = os.path.splitext(out)[0] + '.ass'
open(ass, 'w', encoding='utf-8').write(HEAD + '\n'.join(ev) + '\n')
here = os.path.dirname(os.path.abspath(__file__)).replace('\\', '/')
fc = ('[0:v]fps=30,scale=1080:1920,setsar=1,format=yuv420p[a];[1:v]fps=30,scale=1080:1920,setsar=1,format=yuv420p[b];'
      '[0:a]aresample=48000,aformat=channel_layouts=stereo[x];[1:a]aresample=48000,aformat=channel_layouts=stereo[y];'
      f"[a][x][b][y]concat=n=2:v=1:a=1[v0][aa];[v0]subtitles='{ass.replace(':', chr(92) + ':')}':fontsdir='C\\:/Windows/Fonts'[v]")
subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(ss), '-i', src, '-i', here + '/send.mp4', '-filter_complex', fc,
                '-map', '[v]', '-map', '[aa]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k',
                '-map_metadata', '-1', '-movflags', '+faststart', out], check=True)
print('ok', out, round(D + 1.45, 1))

# python stt.py <take> <lang>  → <take>.mp3 → <take>.json (ElevenLabs scribe, слова с таймингами)
import os, json, urllib.request, uuid, sys, subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
n, lang = sys.argv[1], sys.argv[2]
if not os.path.exists(n + '.mp3'): subprocess.run([FF, '-y', '-loglevel', 'error', '-i', n + '.mp4', '-vn', '-ac', '1', '-b:a', '96k', n + '.mp3'], check=True)
K = open(os.path.expanduser('~/.elevenlabs-key')).read().strip()
b = uuid.uuid4().hex; f = open(n + '.mp3', 'rb').read()
body = (f'--{b}\r\nContent-Disposition: form-data; name="model_id"\r\n\r\nscribe_v1\r\n--{b}\r\nContent-Disposition: form-data; name="language_code"\r\n\r\n{lang}\r\n--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n').encode() + f + f'\r\n--{b}--\r\n'.encode()
r = json.load(urllib.request.urlopen(urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text', data=body, headers={'xi-api-key': K, 'Content-Type': 'multipart/form-data; boundary=' + b}), timeout=600))
json.dump(r, open(n + '.json', 'w', encoding='utf-8'), ensure_ascii=False)
sys.stdout.reconfigure(encoding="utf-8"); print(n, r['text'][:2000])

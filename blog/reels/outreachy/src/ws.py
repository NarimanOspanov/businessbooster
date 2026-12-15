# python ws.py <take> — слова с номерами и таймингами (паузы > 0.6 с — с новой строки)
import json, sys
sys.stdout.reconfigure(encoding='utf-8')
W = [x for x in json.load(open(sys.argv[1] + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
out, prev = [], 0
for i, w in enumerate(W):
    if w['start'] - prev > 0.6: out.append(f"\n[{w['start']:.1f}] ")
    out.append(f"{i}:{w['text']} "); prev = w['end']
print(''.join(out))

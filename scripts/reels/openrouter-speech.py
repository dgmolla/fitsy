#!/usr/bin/python3
"""Fitsy reel narration: send each job in a jobs file to OpenRouter's speech endpoint and save the audio.

usage: OPENROUTER_API_KEY=... openrouter-speech.py <jobs.json> [absolute output folder]
Each job is {"name": ..., plus any speech request fields (model, input, voice, response_format,
timestamp_granularities, provider, speed, ...)}; keys starting with "_" stay local.
In the output folder, or beside the jobs file without one, it writes <name>.<mp3|wav|pcm>, <name>.words.json when timings come back, and
status.json with sizes, errors and the key's usage before and after. It never prints or writes the key.
"""
import base64, json, os, sys, urllib.request, urllib.error

API = 'https://openrouter.ai/api/v1'
KEY = os.environ['OPENROUTER_API_KEY']
JOBS = os.path.abspath(sys.argv[1])
# A secrets run reads its file arguments from private copies it removes afterwards, so it names a folder to keep.
OUT = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.dirname(JOBS)
os.makedirs(OUT, exist_ok=True)
EXT = {'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/pcm': 'pcm', 'audio/L16': 'pcm'}


def scrub(text):
    return text.replace(KEY, '***') if KEY else text


def usage():
    try:
        req = urllib.request.Request(API + '/key', headers={'Authorization': 'Bearer ' + KEY})
        with urllib.request.urlopen(req, timeout=30) as r:
            d = json.load(r).get('data', {})
        return {k: d.get(k) for k in ('usage', 'limit', 'limit_remaining', 'is_free_tier')}
    except Exception as e:
        return {'error': scrub(str(e))[:200]}


jobs = json.load(open(JOBS))
status = {'usage_before': usage(), 'jobs': []}
for j in jobs:
    body = {k: v for k, v in j.items() if k != 'name' and not k.startswith('_')}
    req = urllib.request.Request(API + '/audio/speech', data=json.dumps(body).encode(),
                                 headers={'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json',
                                          'X-Title': 'Fitsy reel voiceover'})
    row = {'name': j['name'], 'model': j.get('model'), 'voice': j.get('voice')}
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            data = r.read(); ctype = r.headers.get('Content-Type', '').split(';')[0].strip()
        if ctype == 'application/json':
            env = json.loads(data)
            audio = base64.b64decode(env['audio']); ctype = env.get('media_type', '').split(';')[0].strip()
            timing = {k: env[k] for k in ('words', 'characters') if k in env}
            if timing:
                json.dump(timing, open(os.path.join(OUT, j['name'] + '.words.json'), 'w'), indent=0)
            row['timings'] = sorted(timing)
        else:
            audio = data
        ext = EXT.get(ctype, j.get('response_format', 'mp3'))
        with open(os.path.join(OUT, j['name'] + '.' + ext), 'wb') as f:
            f.write(audio)
        row.update(ok=True, bytes=len(audio), type=ctype, file=j['name'] + '.' + ext)
    except urllib.error.HTTPError as e:
        row.update(ok=False, code=e.code, error=scrub(e.read()[:600].decode('utf-8', 'replace')))
    except Exception as e:
        row.update(ok=False, error=scrub(str(e))[:300])
    status['jobs'].append(row)
status['usage_after'] = usage()
with open(os.path.join(OUT, 'status.json'), 'w') as f:
    json.dump(status, f, indent=1)
print('done', sum(1 for r in status['jobs'] if r.get('ok')), 'of', len(status['jobs']))

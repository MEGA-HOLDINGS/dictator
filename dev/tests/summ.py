import sys,json
d=json.load(sys.stdin); print(f"{d['pieces']}/{d['total'] or '?'} pieces in one play, bad={d['badPieces']} verified={d['verified']}")

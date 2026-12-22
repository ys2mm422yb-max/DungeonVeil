import json,sys
from seal_preview import challenge
try:
    proof,session,stage=sys.argv[1:]
    print(json.dumps(challenge(proof,session,stage),sort_keys=True,separators=(',',':')))
except Exception:
    print('Optional sealed serving challenge unavailable',file=sys.stderr);sys.exit(1)

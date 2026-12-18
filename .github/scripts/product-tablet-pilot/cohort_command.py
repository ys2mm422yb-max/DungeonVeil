"""Use the same Product configuration for each admitted cohort."""
import argparse
import json
import os
from pathlib import Path

from helper import _require
from pilot_plan import _GROUPS


def command(admitted, group, full_selection):
    _require(admitted.get('authority',{}).get('project')=='android-tablet-chromium'
             and group in ('A','B') and len(full_selection)==20
             and set(full_selection)==_GROUPS['A']|_GROUPS['B'],
             'cohort requires the full unchanged Product environment')
    expected={g:dict(specs=[f for f in full_selection if f in _GROUPS[g]],case_count=count)
              for g,count in [('A',27),('B',18)]}
    _require(admitted.get('plan')==expected,'admitted cohort lists no longer match the exact split')
    return ['timeout','--signal=TERM','--kill-after=30s','55m','pnpm',
            '--dir','artifacts/dungeon-rpg','exec','playwright','test',*expected[group]['specs'],
            '--config=playwright.regression.config.mjs','--project=android-tablet-chromium']


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--cohort',choices=['A','B'],required=True)
    args=parser.parse_args()
    claimed=json.loads(args.plan.read_bytes())
    argv=command(claimed,args.cohort,os.environ.get('SELECTED_PRODUCT_SPECS','').split())
    os.execvp(argv[0],argv)

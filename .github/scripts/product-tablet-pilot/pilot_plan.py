"""Tablet pilot: split the exact full canonical spec list without losing a case."""
import argparse
import json
from pathlib import Path

from helper import _require
from report_join import _index

_A = frozenset('armor-cloud-restore-render autopilot-product-journeys companion-free-movement-evidence '
               'guild-raid-lobby-mobile run-gift-authority solo-equipment-legacy solo-equipment-resume '
               'upgrade-prestige-mobile-hotfix upgrade-prestige-visual visible-upgrade-prestige'.split())
_B = frozenset('autopilot-outside-guild guild-mail-equipment-visual mobile-resource-upgrade companion-runtime '
               'spectator-performance spectator-death-state player-death-state kaykit-chapter-evidence '
               'guild-raid-language-portals menu-turn-sentinel'.split())
_GROUPS = {g: {'tests/'+f+'.spec.mjs' for f in files} for g,files in [('A',_A),('B',_B-{'kaykit-chapter-evidence'}),('C',{'kaykit-chapter-evidence'})]}
_COUNTS={'A':27,'B':17,'C':1}


def plan(selected, catalog):
    rows, files = _index(catalog)
    expected = set.union(*_GROUPS.values())
    _require(type(selected) is list and len(selected)==20 and set(selected)==expected
             and {'tests/'+f for f in files}==expected and len(rows)==45
             and sum(map(len,_GROUPS.values()))==len(expected),
             'pilot requires the complete unmodified tablet selection and catalog')
    groups = {}
    for group,count in _COUNTS.items():
        members = _GROUPS[group]
        _require(sum('tests/'+r[0][1] in members for r in rows)==count,
                 'canonical tablet cohort count changed')
        groups[group] = dict(specs=[f for f in selected if f in members],case_count=count)
    return groups


if __name__ == '__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--resolved-specs',required=True,type=Path)
    args.add_argument('--playwright-catalog',required=True,type=Path)
    inputs=args.parse_args()
    print(json.dumps(plan(inputs.resolved_specs.read_text().split(),
                          json.loads(inputs.playwright_catalog.read_text())),separators=(',',':')))

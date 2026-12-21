"""Tablet pilot planning entry point for trusted GitHub ingress and a local list."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess

from admit_draft import admit
from helper import _require
from pilot_plan import plan
from report_join import _index


def admit_plan(*, event, run, checkout, selection, catalog, event_name, checkout_sha, run_id, attempt):
    # The canonical selector and local Playwright list, not PR text or uploaded
    # artifacts, prove this is the exact full Product selection.
    groups = plan(selection, catalog)
    pr = event.get('pull_request') if type(event) is dict else None
    _require(type(pr) is dict and type(pr.get('base')) is dict and type(pr.get('head')) is dict,
             'missing trusted pull request context')
    opt_in = dict(base=pr['base'].get('sha'), source=pr['head'].get('sha'),
                  number=event.get('number'), selection='FULL_PRODUCT_AUTOPILOT')
    authority = admit(event, run, checkout, opt_in, event_name=event_name,
                      expected_checkout=checkout_sha, runtime_run=run_id, runtime_attempt=attempt)
    identities = [row[0] for row in _index(catalog)[0]]
    catalog_sha256 = sha256(json.dumps(identities, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    return dict(authority=authority, plan=groups, catalog_sha256=catalog_sha256)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--run-receipt', type=Path, required=True)
    parser.add_argument('--resolved-specs', type=Path, required=True)
    parser.add_argument('--playwright-catalog', type=Path, required=True)
    args = parser.parse_args()
    sha, tree, *parents = subprocess.check_output(
        ['git', 'show', '-s', '--format=%H %T %P', 'HEAD'], text=True).split()
    out = admit_plan(
        event=json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_bytes()),
        run=json.loads(args.run_receipt.read_bytes()), checkout=dict(sha=sha, tree=tree, parents=parents),
        selection=args.resolved_specs.read_text().split(), catalog=json.loads(args.playwright_catalog.read_bytes()),
        event_name=os.environ['GITHUB_EVENT_NAME'], checkout_sha=os.environ['GITHUB_SHA'],
        run_id=int(os.environ['GITHUB_RUN_ID']), attempt=int(os.environ['GITHUB_RUN_ATTEMPT']))
    print(json.dumps(out, separators=(',', ':')))


if __name__ == '__main__':
    main()

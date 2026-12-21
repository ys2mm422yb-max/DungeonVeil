"""Independent raw-evidence policy for the one exact tablet pilot."""
from helper import _check_path_set, _path, _require

_PROJECT='android-tablet-chromium'
_ROOMS=(1,10,11,20,21,30,31,40,41,50,51,59,60,61,69,70,71,79,80,81,89,90,91,99,100)
_CHAPTER={f'chapter-evidence-room-{n:02}-{_PROJECT}.png' for n in _ROOMS}
_CHAPTER.update(f'chapter-evidence-room-11-after-{n}s-{_PROJECT}.png' for n in (4,8))


def policy(reference):
    names=reference['canonical_screenshots']
    _require(type(names) is list and len(names)==138 and all(n.endswith('.png') for n in names),
             'invalid original published screenshot reference')
    _check_path_set(names)
    _require(set(reference['roles'])=={'A','B'},'invalid independent cohort roles')
    required={'A':[],'B':[],'C':sorted(_CHAPTER)}; roles={}; aliases={}
    for name in names:
        if name.startswith('autopilot-guild-raid-language-portals-'):
            required['B'].append(name.removeprefix('autopilot-'))
        elif name.startswith('autopilot-spectator-'):
            aliases[name]=('spectator-performance-' if name.startswith('autopilot-spectator-companion-')
                           else 'spectator-death-state-')
    direct={n for n in names if n not in aliases and not n.startswith(
        ('autopilot-guild-raid-language-portals-','player-death-'))}
    _require({n for n in names if n.startswith('chapter-evidence-room-')}==_CHAPTER,
             'invalid original chapter inventory')
    direct -= _CHAPTER
    for group, records in reference['roles'].items():
        for case, attachments in records.items():
            _require(case not in roles and len(attachments)==1,'unexpected role mapping')
            name,mime,relative=attachments[0]
            roles[case]=[(name,mime,relative)]
            if relative is None:
                _require((name,mime)==('room0-menu-turn.json','application/json'),'unexpected inline role')
                continue
            _require((name,mime)==('video','video/webm') and _path(relative).endswith('/video.webm'),
                     'unexpected reference video')
            required[group].append(relative)
    death=['solo','duo-de','duo-en']
    death_video=[x for x in required['B'] if x.startswith('player-death-state-') and x.endswith('/video.webm')]
    _require(len(death_video)==3 and len(required['A'])==2 and len(roles)==8,'incomplete video references')
    for role,video in zip(death,death_video):
        stem=video.rsplit('/',1)[0]+f'/player-death-{role}-{_PROJECT}'
        required['B'] += [stem+'.png',stem+'.trace.json']
    # The unchanged visible-prestige spec writes all five before the
    # collector applies the standard change-aware publication filter.
    required['A'] += [
        f'visible-prestige-{capture}-{_PROJECT}.png'
        for capture in ('menu','bow5','bow2-normal','quiver4','live-run')
    ]
    _check_path_set(required['A']+required['B']+required['C'])
    # Additional deliberate raw captures are not all part of the final public
    # manifest. These names are declared by the unchanged Product specs.
    additional={f'companion-{x}-{_PROJECT}.png' for x in ('management','run')}
    additional|={f'visual-upgrade-prestige-tier-{i}-single-target-{_PROJECT}.png' for i in range(1,6)}
    additional|={f'visual-upgrade-prestige-{x}-{_PROJECT}.png' for x in ('reduced-motion','recovery')}
    direct |= additional

    def observed(paths_a,paths_b,paths_c):
        _require(set(paths_c)==_CHAPTER, 'chapter group must own all and only its original images')
        both=list(paths_a)+list(paths_b)+list(paths_c)
        _check_path_set(both)
        clean=set(both)
        _require(set(required['A'])<=set(paths_a) and set(required['B'])<=set(paths_b)
                 and direct<=clean,'missing independent baseline evidence')
        fixed=direct|set(required['A'])|set(required['B'])|_CHAPTER
        matched={}
        for path in clean-fixed:
            folder,slash,leaf=path.partition('/')
            _require(slash and leaf in aliases and folder.startswith(aliases[leaf])
                     and folder.endswith('-'+_PROJECT) and leaf not in matched,
                     'unreviewed or duplicate raw evidence path')
            matched[leaf]=path
        _require(set(matched)==set(aliases),'missing original spectator captures')
        return clean
    return required,roles,observed

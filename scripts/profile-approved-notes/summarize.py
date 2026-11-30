"""Summarize QPC microsecond events from an installed Windows fixture run."""
import argparse
import json
from pathlib import Path


def union(intervals):
    merged = []
    for left, right in sorted(intervals):
        if right <= left:
            continue
        if merged and left <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], right)
        else:
            merged.append([left, right])
    return merged


def seconds(intervals):
    return round(sum(end - begin for begin, end in union(intervals)) / 1e6, 4)


def main(folder):
    rows = sorted((json.loads(line) for f in folder.glob('events-*.ndjson')
                   for line in f.read_text().splitlines()), key=lambda row: row['start'])
    marks = [r for r in rows if r['type'] == 'phase']
    starts = [r for r in marks if r['name'].startswith('edit-')]
    reports = []
    for i, row in enumerate(starts):
        a = row['start']
        bound = starts[i + 1]['start'] if i + 1 < len(starts) else float('inf')
        def mark(label):
            only = [r for r in marks if a <= r['start'] < bound and r['name'] == label]
            if len(only) != 1:
                raise ValueError(f'Expected one {label} in run {i + 1}, found {len(only)}')
            return only[0]
        b = mark('approved-copy')['start']
        preview = mark('usable-preview')
        assert a < preview['start'] <= mark('approve-request')['start'] <= mark('worker-released')['start'] <= b
        obs = [r for r in rows if a <= r['end'] and r['start'] <= b]
        def spans(types, name=None, start=a, end=b):
            return union((max(start, r['start']), min(end, r['end'])) for r in obs
                         if r['type'] in types and (name is None or r['name'] == name))
        def durations(category):
            return {name: {'count': len([r for r in obs if r['type'] == category and r['name'] == name]),
                           'seconds': seconds(spans({category}, name))}
                    for name in sorted({r['name'] for r in obs if r['type'] == category})}
        def exclusive(types, minus):
            return round(seconds(spans(types | minus)) - seconds(spans(minus)), 4)
        explained = {'inference', 'mapping', 'save'}
        workers = sorted({r['worker'] for r in obs if r['type'] == 'service'})
        verified = [r for r in rows if r['type'] == 'case' and r['name'] == 'verified-' + str(i+1)]
        assert len(verified) == 1 and verified[0]['hash'] == preview['hash']
        native = durations('service')
        report = dict(run=i+1, preview_s=round((preview['start'] - a)/1e6,4),
                      approved_copy_s=round((b-a)/1e6,4), preview_hash=preview['hash'],
                      approval_s=round((b-preview['start'])/1e6,4),
                      copy_after_release_s=round((b-mark('worker-released')['start'])/1e6,4),
                      inference_s=seconds(spans({'inference'})),
                      mapping_inclusive_s=seconds(spans({'mapping'})),
                      mapping_outside_inference_s=exclusive({'mapping'}, {'inference'}),
                      save_inclusive_s=seconds(spans({'save'})),
                      disk_write_s=seconds(spans({'diskWrite'})),
                      save_exclusive_s=exclusive({'save'}, {'mapping','inference'}),
                      residual_s=round((b-a)/1e6-seconds(spans(explained)),4),
                      inference_before_preview_s=seconds(spans({'inference'},end=preview['start'])),
                      inference_after_preview_s=seconds(spans({'inference'},start=preview['start'])),
                      harper_s=seconds(spans({'hostJob'}, 'harper')),
                      unexplained_after_host_jobs_s=round((b-a)/1e6-seconds(spans(explained|{'hostJob'})),4),
                      host_jobs=durations('hostJob'), runtime=durations('inference'),
                      native_rpc=durations('rpc'), native_service=native,
                      native_service_union_s=seconds(spans({'service'})),
                      native_model_calls=sum(native.get(k,{}).get('count',0) for k in ('plan','spans','rank','insert')),
                      spawns=[(r['name'],r['worker']) for r in obs if r['type']=='spawn'],
                      native_workers=workers, begin_qpc_us=a,end_qpc_us=b)
        assert len(workers) > 0
        if i:
            assert workers == [verified[0]['worker']] and not any(n == 'candle' for n,p in report['spawns'])
        reports.append(report)
    return reports


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    print(json.dumps(main(parser.parse_args().folder), indent=2))

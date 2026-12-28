import argparse
import json
import os
import re
import subprocess
from pathlib import Path


PROJECT_ROOT=Path(__file__).resolve().parents[2]
COMPOSE_FILE=PROJECT_ROOT/'docker-compose.yml'
IMAGE_REFERENCE=re.compile(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}\Z')


class DeploymentCommandError(RuntimeError):
    def __init__(self,phase):
        super().__init__(f'Compose deployment phase failed: {phase}.')
        self.phase=phase


def validate_image_reference(value):
    if not isinstance(value,str) or not IMAGE_REFERENCE.fullmatch(value):
        raise ValueError('Image references may contain only registry/path/tag characters.')
    if ':' not in value.rsplit('/',1)[-1]:
        raise ValueError('Use an explicit immutable image tag for deployments.')
    return value


def _read_schedule_settings(env_file):
    if not env_file or not env_file.is_file(): return {}
    settings={}
    for line in env_file.read_text(encoding='utf-8').splitlines():
        key,separator,value=line.partition('=')
        if separator and key.strip() in {'BACKUP_SCHEDULE_ENABLED','RETENTION_SCHEDULE_ENABLED'}:
            settings[key.strip()]=value.strip().strip('"\'').lower()
    return settings


def _compose_command(compose_file,env_file,arguments):
    command=['docker','compose','--file',str(compose_file)]
    if env_file is not None: command.extend(['--env-file',str(env_file)])
    return [*command,*arguments]


def _execute(runner,compose_file,env_file,environment,arguments,timeout,phase):
    try:
        result=runner(
            _compose_command(compose_file,env_file,arguments),
            cwd=str(PROJECT_ROOT),
            env=environment,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (OSError,subprocess.TimeoutExpired):
        raise DeploymentCommandError(phase) from None
    if result.returncode!=0: raise DeploymentCommandError(phase)
    return result.stdout.strip()


def deploy_compose(candidate_image,previous_image,*,compose_file=COMPOSE_FILE,env_file=None,timeout=180,runner=subprocess.run):
    candidate_image=validate_image_reference(candidate_image)
    previous_image=validate_image_reference(previous_image)
    if candidate_image==previous_image: raise ValueError('Candidate and previous application images must differ.')
    compose_file=Path(compose_file).resolve()
    env_file=Path(env_file).resolve() if env_file else (PROJECT_ROOT/'.env' if (PROJECT_ROOT/'.env').is_file() else None)
    if env_file is not None and not env_file.is_file(): raise ValueError('Compose environment file does not exist.')

    environment=os.environ.copy()
    environment['API_IMAGE']=candidate_image
    current_services=_execute(runner,compose_file,env_file,environment,['ps','--services','--status','running'],timeout,'inspect')
    services=['api','worker']
    file_schedule_settings=_read_schedule_settings(env_file)
    schedule_enabled=any(
        environment.get(key,file_schedule_settings.get(key,'false')).strip().lower()=='true'
        for key in ('BACKUP_SCHEDULE_ENABLED','RETENTION_SCHEDULE_ENABLED')
    )
    if 'scheduler' in current_services.splitlines() or schedule_enabled: services.append('scheduler')

    _execute(runner,compose_file,env_file,environment,['pull',*services],timeout,'pull-candidate')
    _execute(runner,compose_file,env_file,environment,['run','--rm','api','alembic','upgrade','head'],timeout,'forward-migration')

    try:
        _execute(runner,compose_file,env_file,environment,
                 ['up','--detach','--no-build','--pull','always','--wait','--wait-timeout',str(timeout),*services],
                 timeout,'candidate-health')
        _execute(runner,compose_file,env_file,environment,
                 ['exec','--no-TTY','api','python','scripts/release_smoke.py'],timeout,'candidate-smoke')
        return {'status':'deployed','image':candidate_image}
    except DeploymentCommandError:
        rollback_environment=environment.copy()
        rollback_environment['API_IMAGE']=previous_image
        try:
            _execute(runner,compose_file,env_file,rollback_environment,['pull',*services],timeout,'pull-previous')
            _execute(runner,compose_file,env_file,rollback_environment,
                     ['up','--detach','--no-build','--pull','always','--wait','--wait-timeout',str(timeout),*services],
                     timeout,'previous-health')
            _execute(runner,compose_file,env_file,rollback_environment,
                     ['exec','--no-TTY','api','python','scripts/release_smoke.py'],timeout,'previous-smoke')
            return {'status':'rolled_back','image':previous_image}
        except DeploymentCommandError:
            raise DeploymentCommandError('rollback-health-or-smoke; schema was not downgraded') from None


def main(argv=None):
    parser=argparse.ArgumentParser(description='Health-gated Docker Compose application deployment with image-only rollback.')
    parser.add_argument('--image',required=True,help='Candidate image reference with an immutable tag.')
    parser.add_argument('--previous-image',required=True,help='Last known-good image reference with an immutable tag.')
    parser.add_argument('--env-file',help='Compose environment file; defaults to the root .env when present.')
    parser.add_argument('--timeout',type=int,default=180)
    args=parser.parse_args(argv)
    if not 30<=args.timeout<=1800:
        print(json.dumps({'status':'invalid','phase':'timeout'},separators=(',',':')))
        return 2
    try:
        result=deploy_compose(args.image,args.previous_image,env_file=args.env_file,timeout=args.timeout)
    except (ValueError,DeploymentCommandError) as error:
        phase=getattr(error,'phase','invalid-image-reference')
        print(json.dumps({'status':'failed','phase':phase},separators=(',',':')))
        return 2
    print(json.dumps(result,separators=(',',':')))
    return 1 if result['status']=='rolled_back' else 0


if __name__=='__main__':
    raise SystemExit(main())
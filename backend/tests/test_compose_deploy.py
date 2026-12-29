from pathlib import Path
from subprocess import CompletedProcess

import pytest

from scripts.deploy_compose import DeploymentCommandError,deploy_compose,validate_image_reference


def test_image_references_require_explicit_tags_and_reject_shell_syntax():
    assert validate_image_reference('registry.example.org/itclub/api:release-123')=='registry.example.org/itclub/api:release-123'
    with pytest.raises(ValueError):
        validate_image_reference('itclub/api:current;whoami')
    with pytest.raises(ValueError):
        validate_image_reference('itclub/api')


def test_failed_candidate_smoke_rolls_back_only_the_application_image(tmp_path):
    environment_file=tmp_path/'.env'
    environment_file.write_text('BACKUP_SCHEDULE_ENABLED=false\n',encoding='utf-8')
    calls=[]
    candidate='registry.example.org/itclub/api:release-456'
    previous='registry.example.org/itclub/api:release-455'

    def fake_runner(command,*,env,**_):
        calls.append((command,env['API_IMAGE']))
        if 'ps' in command and '--status' in command:
            return CompletedProcess(command,0,'api\nworker\n','')
        if command[-2:]==['python','scripts/release_smoke.py'] and env['API_IMAGE']==candidate:
            return CompletedProcess(command,1,'','smoke check failed')
        return CompletedProcess(command,0,'','')

    result=deploy_compose(candidate,previous,compose_file=Path('docker-compose.yml'),env_file=environment_file,runner=fake_runner)

    assert result=={'status':'rolled_back','image':previous}
    assert any('alembic' in command and 'upgrade' in command and 'head' in command for command,_ in calls)
    assert not any('downgrade' in command for command,_ in calls)
    assert any(command[:3]==['docker','compose','--file'] and image==previous and 'up' in command for command,image in calls)
    assert calls[-1][1]==previous


def test_deploy_includes_a_running_backup_scheduler_in_the_image_rollout(tmp_path):
    environment_file=tmp_path/'.env'
    environment_file.write_text('BACKUP_SCHEDULE_ENABLED=true\n',encoding='utf-8')
    calls=[]

    def fake_runner(command,**_):
        calls.append(command)
        if 'ps' in command and '--status' in command:
            return CompletedProcess(command,0,'api\nworker\nscheduler\n','')
        return CompletedProcess(command,0,'','')

    result=deploy_compose('itclub/api:release-2','itclub/api:release-1',env_file=environment_file,runner=fake_runner)

    assert result['status']=='deployed'
    assert any('scheduler' in command for command in calls if 'up' in command)


def test_deploy_starts_scheduler_when_only_personal_data_retention_is_enabled(tmp_path,monkeypatch):
    environment_file=tmp_path/'.env'
    environment_file.write_text('BACKUP_SCHEDULE_ENABLED=false\nRETENTION_SCHEDULE_ENABLED=true\n',encoding='utf-8')
    monkeypatch.setenv('BACKUP_SCHEDULE_ENABLED','false')
    monkeypatch.delenv('RETENTION_SCHEDULE_ENABLED',raising=False)
    calls=[]

    def fake_runner(command,**_):
        calls.append(command)
        if 'ps' in command and '--status' in command:
            return CompletedProcess(command,0,'api\nworker\n','')
        return CompletedProcess(command,0,'','')

    result=deploy_compose('itclub/api:release-2','itclub/api:release-1',env_file=environment_file,runner=fake_runner)

    assert result['status']=='deployed'
    assert any('scheduler' in command for command in calls if 'up' in command)


def test_failed_database_migration_does_not_attempt_an_automatic_rollback():
    calls=[]

    def fake_runner(command,**_):
        calls.append(command)
        if 'alembic' in command: return CompletedProcess(command,1,'','migration failed')
        return CompletedProcess(command,0,'','')

    with pytest.raises(DeploymentCommandError):
        deploy_compose('itclub/api:release-2','itclub/api:release-1',env_file=None,runner=fake_runner)
    assert not any('downgrade' in command for command in calls)
    assert not any('up' in command for command in calls)


def test_candidate_health_timeout_triggers_image_only_rollback():
    calls=[]
    candidate='itclub/api:release-2'
    previous='itclub/api:release-1'

    def fake_runner(command,*,env,**_):
        calls.append((command,env['API_IMAGE']))
        if command[-2:]==['python','scripts/release_smoke.py'] and env['API_IMAGE']==candidate:
            raise __import__('subprocess').TimeoutExpired(command,180)
        return CompletedProcess(command,0,'','')

    result=deploy_compose(candidate,previous,env_file=None,runner=fake_runner)

    assert result=={'status':'rolled_back','image':previous}
    assert not any('downgrade' in command for command,_ in calls)
    assert calls[-1][1]==previous
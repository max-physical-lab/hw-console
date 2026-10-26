import pytest

from tests.toy_robot import toy


@pytest.fixture
def biped(tmp_path):
    return toy("biped_lite", tmp_path)


@pytest.fixture
def arm(tmp_path):
    return toy("arm2", tmp_path)

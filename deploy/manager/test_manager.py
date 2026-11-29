import json
import os
import unittest
from unittest.mock import MagicMock, patch
import sys

# The default suite has no AWS dependency and performs no network calls.
os.environ.update(TABLE="test",ACCOUNT="123456789012",HOST_DOCUMENT="test-document")
sys.modules.setdefault("boto3", MagicMock())
sys.modules.setdefault("botocore", MagicMock())
class ClientError(Exception):
    pass
sys.modules.setdefault("botocore.exceptions", MagicMock(ClientError=ClientError))
import controller as c
from lifecycle import transition, Rejected, public_status

def launched():
    return transition({"phase":"released"},{"action":"launch","minutes":30,"consent":True},100)

class LifecycleTests(unittest.TestCase):
    def test_launch_requires_bounded_session_and_deletion_consent(self):
        for minutes,consent in ((0,True),(121,True),(True,True),(30,False)):
            with self.assertRaises(Rejected):
                transition({"phase":"released"},{"action":"launch","minutes":minutes,"consent":consent},100)
        self.assertEqual(launched()["expires"],1900)

    def test_pause_resume_preserve_expiry(self):
        s=launched()
        pause=transition(dict(s,phase="ready"),{"action":"pause"},110)
        resume=transition(dict(pause,phase="paused"),{"action":"resume"},120)
        self.assertEqual((pause["goal"],resume["goal"],resume["expires"]),("paused","running",s["expires"]))

    def test_wrong_confirmation_and_expired_resume_rejected(self):
        s=launched()
        for body,now in (({"action":"release","confirm":"wrong"},120),({"action":"resume"},9999)):
            with self.assertRaises(Rejected):
                transition(dict(s,phase="paused"),body,now)
        self.assertEqual(transition(s,{"action":"release","confirm":s["session"]},120)["goal"],"released")

    def test_guest_cannot_change_environment(self):
        e={"routeKey":"POST /environment","requestContext":{"authorizer":{"jwt":{"claims":{"sub":"test","token_use":"access","cognito:groups":"not-administrators"}}}}}
        self.assertEqual(c.handler(e,None)["statusCode"],403)
        self.assertEqual(c.handler({"routeKey":"GET /environment"},None)["statusCode"],401)

    def test_public_status_redacts_instance_and_command(self):
        view=public_status(dict(launched(),instance="private",command="secret"),False)
        self.assertFalse({"instance","command","session"} & view.keys())

    def test_guest_result_is_bound_to_actor(self):
        s=dict(launched(),phase="ready",checked=110)
        with patch.object(c.table,"get_item",return_value={"Item":{"commandId":"mine"}}):
            with self.assertRaises(Rejected):
                c.guest(s,"actor",{"action":"result","command":"someone-else"},115)

    def test_guest_write_quota(self):
        s=dict(launched(),phase="ready",checked=110)
        with patch.object(c.table,"get_item",return_value={"Item":{"used":6}}):
            self.assertEqual(c.guest(s,"actor",{"action":"deploy"},115)["statusCode"],429)

    def test_expiry_removes_workloads_without_browser(self):
        s=launched()
        with patch.object(c,"stack",return_value=None),patch.object(c,"delete_owned_bucket",return_value=True),patch.object(c,"ssm"):
            c.reconcile(s,1901)
        self.assertEqual(s["phase"],"released")

    def test_bucket_ownership_mismatch_protects_data(self):
        with patch.object(c,"s3") as client:
            client.get_bucket_tagging.return_value={"TagSet":[]}
            with self.assertRaises(Rejected):
                c.delete_owned_bucket("example","session")
            client.delete_objects.assert_not_called()
            client.delete_bucket.assert_not_called()

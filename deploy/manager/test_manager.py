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
    def environment_request(self, body=None, admin=True):
        claims={"sub":"test","token_use":"access","cognito:groups":"administrators" if admin else "guests"}
        return c.handler({"routeKey":("POST" if body is not None else "GET")+" /environment",
            "requestContext":{"authorizer":{"jwt":{"claims":claims}}},"body":json.dumps(body)},None)

    def test_launch_limit_default_permissions_and_validation(self):
        with patch.object(c.table,"get_item",return_value={}):
            self.assertEqual(json.loads(self.environment_request()["body"])["dailyLaunchLimit"],5)
            self.assertNotIn("dailyLaunchLimit",json.loads(self.environment_request(admin=False)["body"]))
            for value in (None,True,2.5,"4",-1,49):
                self.assertEqual(self.environment_request({"action":"setDailyLaunchLimit","limit":value})["statusCode"],400)
            self.assertEqual(self.environment_request({"action":"setDailyLaunchLimit","limit":48},False)["statusCode"],403)

    def test_save_limit_preserves_session_and_counter(self):
        state=dict(launched(),phase="ready")
        with patch.object(c.table,"get_item",return_value={"Item":{"data":json.dumps(state)}}), patch.object(c.table,"update_item") as update:
            for limit in (0,48):
                response=self.environment_request({"action":"setDailyLaunchLimit","limit":limit})
                self.assertEqual(json.loads(response["body"]),public_status(state,True,limit))
                writes=[call.kwargs for call in update.call_args_list]
                self.assertTrue(all(w["Key"]=={"id":"environment"} for w in writes))
                self.assertEqual([w["UpdateExpression"] for w in writes],
                    ["SET lockOwner=:o, lockUntil=:u","SET dailyLaunchLimit=:cap","REMOVE lockOwner, lockUntil"])
                self.assertEqual(writes[1]["ExpressionAttributeValues"][":cap"],limit)
                update.reset_mock()

    def test_launch_uses_configured_limit_and_existing_utc_counter(self):
        body={"action":"launch","minutes":30,"consent":True}
        class AtCapacity(Exception):
            pass
        counts={"launches:0":4}
        def debit(**kwargs):
            key=kwargs["Key"]["id"]
            if key.startswith("launches:"):
                self.assertEqual(kwargs["ConditionExpression"],"attribute_not_exists(launches) OR launches < :cap")
                if counts.get(key,0)>=kwargs["ExpressionAttributeValues"][":cap"]:
                    raise AtCapacity()
                counts[key]=counts.get(key,0)+1
        with patch.object(c,"table") as table, patch.object(c.time,"time",return_value=86399) as clock:
            table.meta.client.exceptions.ConditionalCheckFailedException=AtCapacity
            table.update_item.side_effect=debit
            table.get_item.return_value={}
            self.assertEqual(self.environment_request(body)["statusCode"],200)
            self.assertEqual(self.environment_request(body)["statusCode"],429)
            table.get_item.return_value={"Item":{"dailyLaunchLimit":3}}
            self.assertEqual(self.environment_request(body)["statusCode"],429)
            table.get_item.return_value={"Item":{"dailyLaunchLimit":6}}
            self.assertEqual(self.environment_request(body)["statusCode"],200)
            clock.return_value=86400
            table.get_item.return_value={"Item":{"dailyLaunchLimit":0}}
            self.assertEqual(self.environment_request(body)["statusCode"],429)
            table.get_item.return_value={"Item":{"dailyLaunchLimit":1}}
            self.assertEqual(self.environment_request(body)["statusCode"],200)
            self.assertEqual(counts,{"launches:0":6,"launches:1":1})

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

    def test_repository_controls_require_administrator(self):
        state=dict(launched(),phase="ready",checked=110)
        with patch.object(c.table,"get_item",return_value={}),patch.object(c,"host_command") as dispatch:
            for action in ("deployRepo","appDetails","restoreRelease","envKey","updateEnv"):
                self.assertEqual(c.guest(state,"guest",{"action":action},115)["statusCode"],403)
            dispatch.assert_not_called()

    def test_compute_reference_is_bound_to_an_admin_claim(self):
        state=dict(launched(),phase="ready",checked=110,instance="test")
        with patch.object(c.table,"get_item",return_value={}),patch.object(c,"host_command",return_value="cmd") as dispatch:
            for admin in (False,True):
                result=c.guest(state,"user",{"action":"inspect","reference":True},115,admin)
                self.assertEqual(result["statusCode"],202)
                self.assertEqual(dispatch.call_args.args[-1]["reference"],admin)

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

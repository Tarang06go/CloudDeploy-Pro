"""API Gateway JWT routes and a scheduled reconciliation loop. Lambda timeout is 50s."""
import base64
import hashlib
import json
import os
import re
import secrets
import time
from uuid import uuid4
import boto3
from botocore.exceptions import ClientError
from lifecycle import DEFAULT_DAILY_LAUNCH_LIMIT, Rejected, public_status, transition

env = os.environ
table = boto3.resource("dynamodb").Table(env["TABLE"])
cf, ssm, ec2, s3 = (boto3.client(s) for s in ("cloudformation","ssm","ec2","s3"))
OWNER = env["ACCOUNT"]
ORIGIN = "https://tarang06go.github.io"

def read_environment():
    row = table.get_item(Key={"id":"environment"}, ConsistentRead=True).get("Item", {})
    state = json.loads(row.get("data", '{"phase":"released","goal":"released"}'))
    return state, int(row.get("dailyLaunchLimit", DEFAULT_DAILY_LAUNCH_LIMIT))

def stack(name, session):
    try:
        obj = cf.describe_stacks(StackName=name)["Stacks"][0]
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ValidationError" and "does not exist" in str(exc):
            return None
        raise
    if {"Key":"KavyrSession","Value":session} not in obj.get("Tags",[]):
        raise Rejected("Stack ownership mismatch.")
    return obj

def create(name, template, params, session):
    cf.create_stack(StackName=name, TemplateURL=env["ASSET_URL"]+"/"+template+".yaml",
        RoleARN=env["PROVISION_ROLE"], Capabilities=["CAPABILITY_IAM"], OnFailure="DO_NOTHING",
        Parameters=[dict(ParameterKey=k,ParameterValue=v) for k,v in params.items()],
        Tags=[dict(Key="KavyrSession",Value=session)],ClientRequestToken=session+"-"+template)

def output(obj, key):
    return next(x["OutputValue"] for x in obj["Outputs"] if x["OutputKey"] == key)

def delete_owned_bucket(bucket, session):
    try:
        tags = s3.get_bucket_tagging(Bucket=bucket,ExpectedBucketOwner=OWNER)["TagSet"]
    except ClientError as exc:
        if exc.response["Error"]["Code"] in ("NoSuchBucket","404"):
            return True
        raise
    if {"Key":"KavyrSession","Value":session} not in tags:
        raise Rejected("Bucket ownership mismatch.")
    page = s3.list_objects_v2(Bucket=bucket,ExpectedBucketOwner=OWNER,MaxKeys=500)
    keys = [dict(Key=x["Key"]) for x in page.get("Contents",[])]
    if keys:
        result=s3.delete_objects(Bucket=bucket,ExpectedBucketOwner=OWNER,Delete={"Objects":keys,"Quiet":True})
        if result.get("Errors"):
            raise Rejected("Bucket cleanup requires another attempt.")
        return False
    s3.delete_bucket(Bucket=bucket,ExpectedBucketOwner=OWNER)
    return True

def host_command(instance, mode, payload=None):
    data=base64.urlsafe_b64encode(json.dumps(payload or {}).encode()).decode()
    return ssm.send_command(InstanceIds=[instance],DocumentName=env["HOST_DOCUMENT"],
        Parameters={"mode":[mode],"payload":[data]},TimeoutSeconds=120)["Command"]["CommandId"]

def result(instance, command):
    try:
        return ssm.get_command_invocation(CommandId=command,InstanceId=instance)
    except ClientError as exc:
        if exc.response["Error"]["Code"]=="InvocationDoesNotExist":
            return {"Status":"Pending"}
        raise

def reconcile(s, now):
    if s["phase"]=="released":
        return
    ident=s["session"]
    prefix="kavyr-demo-"+ident
    platform, jobs=prefix+"-host",prefix+"-jobs"
    bucket=prefix+"-"+OWNER
    host=stack(platform,ident)
    workers=stack(jobs,ident)
    if now>=s["expires"] or s["goal"]=="released":
        s.update(phase="releasing",goal="released",detail="Releasing session resources")
        s.pop("health",None)
        for obj in (host, workers):
            if obj:
                status=obj["StackStatus"]
                if not status.endswith("IN_PROGRESS"):
                    cf.delete_stack(StackName=obj["StackId"],RoleARN=env["PROVISION_ROLE"])
                return
        if not delete_owned_bucket(bucket, ident):
            return
        try:
            ssm.delete_parameter(Name="/"+platform+"/admin-password")
        except ssm.exceptions.ParameterNotFound:
            pass
        s.clear()
        s.update(phase="released",goal="released",checked=now,detail="Session resources released")
        return
    if not host:
        try:
            ssm.put_parameter(Name="/"+platform+"/admin-password",Type="SecureString",
                              Value=secrets.token_urlsafe(40),Overwrite=False)
        except ssm.exceptions.ParameterAlreadyExists:
            pass
        create(platform,"platform",{"RepoUrl":"https://github.com/Tarang06go/CloudDeploy-Pro",
               "JobsStackName":jobs,"Revision":env["REVISION"]},ident)
        return
    for obj in (host,workers):
        if obj and obj["StackStatus"] not in ("CREATE_COMPLETE","UPDATE_COMPLETE"):
            s["detail"]=obj["StackName"]+" · "+obj["StackStatus"]
            if "FAILED" in obj["StackStatus"] or "ROLLBACK" in obj["StackStatus"]:
                s["phase"]="failed"
            return
    instance=output(host,"InstanceId")
    s["instance"]=instance
    if not workers:
        create(jobs,"jobs",dict(HostRoleArn=output(host,"HostRoleArn"), WorkerZipBucket=env["ASSETS"],
               WorkerZipKey=env["ASSET_KEY"]+"/worker.zip", ImagesBucketName=bucket,MediaLabOrigin=ORIGIN),ident)
        s["detail"]="Creating the thumbnail queue and worker"
        return
    state=ec2.describe_instances(InstanceIds=[instance])["Reservations"][0]["Instances"][0]["State"]["Name"]
    if s["goal"]=="paused":
        if state=="running":
            ec2.stop_instances(InstanceIds=[instance])
        s.update(phase="paused" if state=="stopped" else "pausing",detail="Host "+state+" · queued work can finish")
        s.pop("health",None)
        return
    if state=="stopped":
        ec2.start_instances(InstanceIds=[instance])
    if state!="running":
        s["detail"]="Host "+state
        return
    if not s.get("command"):
        s["command"]=host_command(instance,"probe" if s.get("initialized") else "initialize")
        s["detail"]="Checking host, API, database and MediaLab"
        return
    response=result(instance,s["command"])
    if response["Status"] in ("Pending","InProgress","Delayed"):
        return
    s.pop("command")
    if response["Status"]!="Success":
        s.update(phase="checking",detail="Host readiness check did not pass")
        s.pop("health",None)
        return
    health=json.loads(response["StandardOutputContent"])
    if health.get("ready") is not True:
        raise Rejected("Host readiness check did not pass.")
    s.update(initialized=True,phase="ready",checked=now,detail="API and reference application passed readiness",health=health)

def reply(code, body):
    return {"statusCode":code,"headers":{"Cache-Control":"no-store","Content-Type":"application/json"},"body":json.dumps(body)}

def handler(event, context):
    tick = event == {"task":"reconcile"}
    claims=event.get("requestContext",{}).get("authorizer",{}).get("jwt",{}).get("claims",{})
    if not tick and (claims.get("token_use")!="access" or not claims.get("sub")):
        return reply(401,{"message":"Sign in first."})
    groups=claims.get("cognito:groups","")
    admin="administrators" in re.findall(r"[A-Za-z0-9_-]+",str(groups))
    route=event.get("routeKey")
    now=int(time.time())
    if tick and read_environment()[0]["phase"]=="released":
        return reply(200,{})
    if not tick and route=="GET /environment":
        state, limit = read_environment()
        return reply(200,public_status(state,admin,limit))
    if not tick and route=="POST /environment" and not admin:
        return reply(403,{"message":"Administrator access required."})
    if not tick and route not in ("POST /environment","POST /guest"):
        return reply(404,{})
    token=uuid4().hex
    try:
        table.update_item(Key={"id":"environment"},UpdateExpression="SET lockOwner=:o, lockUntil=:u",
            ConditionExpression="attribute_not_exists(lockUntil) OR lockUntil < :n",
            ExpressionAttributeValues={":o":token,":u":now+65,":n":now})
    except table.meta.client.exceptions.ConditionalCheckFailedException:
        return reply(409,{"message":"Another operation is in progress. Retry shortly."})
    try:
        s, limit = read_environment()
        try:
            if tick:
                reconcile(s,now)
            else:
                body=json.loads(event.get("body") or "{}")
                if not isinstance(body,dict):
                    raise Rejected("Invalid request.")
                if route=="POST /guest":
                    return guest(s,claims["sub"],body,now,admin)
                if body.get("action")=="setDailyLaunchLimit":
                    limit=body.get("limit")
                    if type(limit) is not int or not 0 <= limit <= 48:
                        raise Rejected("Enter a whole number from 0 to 48.")
                    table.update_item(Key={"id":"environment"},UpdateExpression="SET dailyLaunchLimit=:cap",
                        ConditionExpression="lockOwner=:o",ExpressionAttributeValues={":o":token,":cap":limit})
                    return reply(200,public_status(s,admin,limit))
                proposed=transition(s,body,now)
                if body.get("action")=="launch":
                    if limit==0:
                        return reply(429,{"message":"New cloud launches are disabled."})
                    # Atomic daily quota. Debit before allocating so a crash cannot bypass it.
                    try:
                        table.update_item(Key={"id":"launches:"+str(now//86400)},
                            UpdateExpression="SET expires=:e ADD launches :one",
                            ConditionExpression="attribute_not_exists(launches) OR launches < :cap",
                            ExpressionAttributeValues={":e":now+172800,":one":1,":cap":limit})
                    except table.meta.client.exceptions.ConditionalCheckFailedException:
                        return reply(429,{"message":f"The daily limit of {limit} launches has been reached. It resets at 00:00 UTC."})
                s=proposed
        except (ValueError, KeyError) as exc:
            if not tick:
                return reply(400,{"message":str(exc)[:160]})
            s["detail"]="Reconciliation needs attention. The expiry remains active."
            s.pop("health",None)
            s["phase"]="releasing" if s["goal"]=="released" else "checking"
        except ClientError as exc:
            if not tick:
                raise
            s["detail"]="AWS returned "+exc.response["Error"]["Code"]+"; reconciliation will retry"
            s["phase"]="releasing" if now>=s["expires"] or s["goal"]=="released" else "checking"
            s.pop("health",None)
        table.update_item(Key={"id":"environment"},UpdateExpression="SET #d=:d",ConditionExpression="lockOwner=:o",
            ExpressionAttributeNames={"#d":"data"},ExpressionAttributeValues={":d":json.dumps(s),":o":token})
        return reply(200,public_status(s,admin,limit))
    finally:
        table.update_item(Key={"id":"environment"},UpdateExpression="REMOVE lockOwner, lockUntil",
            ConditionExpression="lockOwner=:o",ExpressionAttributeValues={":o":token})

def guest(s, subject, body, now, admin=False):
    if s["phase"]!="ready" or now>=s["expires"] or now-s["checked"]>180:
        raise Rejected("The environment is unavailable.")
    actor=hashlib.sha256((s["session"]+":"+subject).encode()).hexdigest()[:20]
    key={"id":"guest:"+actor}
    entry=table.get_item(Key=key,ConsistentRead=True).get("Item",{})
    action=body.get("action")
    if action=="result":
        if not entry.get("commandId") or body.get("command")!=entry["commandId"]:
            raise Rejected("Unknown operation.")
        invocation=result(s["instance"],entry["commandId"])
        if invocation["Status"]=="Success":
            return reply(200,{"status":"Success","data":json.loads(invocation["StandardOutputContent"])})
        return reply(200,{"status":invocation["Status"]})
    admin_action=action in ("catalog","startApp","stopApp","setProbe","redeployApp","deployRepo","appDetails","restoreRelease","envKey","updateEnv")
    if admin_action and not admin:
        return reply(403,{"message":"Administrator access required."})
    if not admin_action and action not in ("inspect","deploy","rollback","submit","dispatch","job"):
        raise Rejected("Unknown operation.")
    if now<int(entry.get("last",0))+2:
        return reply(429,{"message":"Wait before submitting another operation."})
    if entry.get("commandId") and result(s["instance"],entry["commandId"])["Status"] in ("Pending","InProgress","Delayed"):
        return reply(409,{"message":"Your previous operation is still running."})
    cost=action in ("deploy","rollback","submit","startApp","redeployApp","deployRepo","restoreRelease")
    if cost and entry.get("used",0)>=6:
        return reply(429,{"message":"Session operation quota reached."})
    if int(entry.get("calls",0))>=180:
        return reply(429,{"message":"Session request quota reached."})
    payload=body.get("input",{})
    if not isinstance(payload,dict) or len(json.dumps(payload))>1700:
        raise Rejected("Invalid operation input.")
    entry.update(key,expires=s["expires"]+86400,last=now,used=int(entry.get("used",0))+int(cost),calls=int(entry.get("calls",0))+1)
    # Charge before dispatch. A failed command cannot become an unmetered retry.
    table.put_item(Item=entry)
    reference = admin and body.get("reference") is True and action in ("inspect","submit","dispatch","job")
    command=host_command(s["instance"],"admin" if admin_action else "guest",{"actor":actor,"action":action,"input":payload,"reference":reference})
    table.update_item(Key=key,UpdateExpression="SET commandId=:c",ExpressionAttributeValues={":c":command})
    return reply(202,{"command":command})

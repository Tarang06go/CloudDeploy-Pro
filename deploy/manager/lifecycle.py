"""Desired-state transitions for a single expiring, disposable demo session."""
from uuid import uuid4

DEFAULT_DAILY_LAUNCH_LIMIT = 5

class Rejected(ValueError):
    pass

def transition(state, body, now):
    action = body.get("action")
    if action == "launch":
        if state["phase"] != "released":
            raise Rejected("Release the current session first.")
        minutes = body.get("minutes")
        if type(minutes) is not int or minutes not in (30, 60, 120) or body.get("consent") is not True:
            raise Rejected("Choose a supported lifetime and confirm automatic deletion.")
        return dict(phase="launching", goal="running", session=uuid4().hex[:16],
                    expires=now+minutes*60, checked=now, detail="Allocating the private host")
    if state["phase"] == "released":
        raise Rejected("There is no active session.")
    if action == "release":
        if body.get("confirm") != state["session"]:
            raise Rejected("Enter the session ID to confirm deletion.")
        return {**state,"goal":"released","phase":"releasing"}
    if now >= state["expires"] or state["goal"] == "released":
        raise Rejected("Session is being released.")
    if action == "pause" and state["phase"] == "ready":
        return {**state,"goal":"paused","phase":"pausing"}
    if action == "resume" and state["phase"] == "paused":
        return {**state,"goal":"running","phase":"resuming"}
    raise Rejected("Operation is unavailable in this phase.")

def public_status(state, admin, daily_launch_limit=DEFAULT_DAILY_LAUNCH_LIMIT):
    keys = ("phase","expires","checked","detail","health")
    result = {k:state[k] for k in keys if k in state}
    result["role"] = "administrator" if admin else "guest"
    if admin:
        result["dailyLaunchLimit"] = daily_launch_limit
    if admin and "session" in state:
        result["session"] = state["session"]
    return result

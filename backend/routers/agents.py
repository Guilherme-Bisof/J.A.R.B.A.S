from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, select

from core.agents_engine import (
    execute_scheduled_task,
    list_agents,
    run_specialized_agent,
)
from database import get_session
from models import ScheduledTask, utc_now

router = APIRouter()


class AgentRunBody(BaseModel):
    prompt: str
    project_id: Optional[str] = None
    save_to_inbox: bool = False


class ScheduleCreateBody(BaseModel):
    name: str
    task_type: str = "agent_prompt"  # agent_prompt | routine | pattern_scan
    agent_id: Optional[str] = "planner"
    payload: str = ""
    schedule_time: Optional[str] = None  # HH:MM
    interval_minutes: Optional[int] = None


def _serialize_task(t: ScheduledTask) -> dict:
    return {
        "id": t.id,
        "name": t.name,
        "task_type": t.task_type,
        "agent_id": t.agent_id,
        "payload": t.payload,
        "schedule_time": t.schedule_time,
        "interval_minutes": t.interval_minutes,
        "enabled": t.enabled,
        "last_run_at": t.last_run_at.isoformat() if t.last_run_at else None,
        "last_status": t.last_status,
        "last_output": t.last_output,
        "created_at": t.created_at.isoformat(),
    }


@router.get("/")
def get_agents():
    """Lista os 6 agentes especializados do J.A.R.B.A.S."""
    return list_agents()


@router.post("/{agent_id}/run")
def run_agent_endpoint(
    agent_id: str,
    body: AgentRunBody,
    session: Session = Depends(get_session),
):
    """Executa um agente especializado com RAG 2.0 hibrido."""
    try:
        return run_specialized_agent(
            session,
            agent_id=agent_id,
            prompt=body.prompt,
            project_id=body.project_id,
            save_to_inbox=body.save_to_inbox,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/schedules")
def list_schedules(session: Session = Depends(get_session)):
    rows = session.exec(select(ScheduledTask).order_by(ScheduledTask.created_at.desc())).all()
    return [_serialize_task(r) for r in rows]


@router.post("/schedules")
def create_schedule(body: ScheduleCreateBody, session: Session = Depends(get_session)):
    if body.task_type not in ("agent_prompt", "routine", "pattern_scan"):
        raise HTTPException(status_code=400, detail="task_type inválido.")
    task = ScheduledTask(
        name=body.name.strip(),
        task_type=body.task_type,
        agent_id=body.agent_id,
        payload=body.payload.strip(),
        schedule_time=body.schedule_time.strip() if body.schedule_time else None,
        interval_minutes=body.interval_minutes,
        enabled=True,
    )
    session.add(task)
    session.commit()
    session.refresh(task)
    return _serialize_task(task)


@router.patch("/schedules/{task_id}/toggle")
def toggle_schedule(task_id: str, session: Session = Depends(get_session)):
    task = session.get(ScheduledTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Tarefa agendada não encontrada.")
    task.enabled = not task.enabled
    task.updated_at = utc_now()
    session.add(task)
    session.commit()
    session.refresh(task)
    return _serialize_task(task)


@router.delete("/schedules/{task_id}")
def delete_schedule(task_id: str, session: Session = Depends(get_session)):
    task = session.get(ScheduledTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Tarefa agendada não encontrada.")
    session.delete(task)
    session.commit()
    return {"deleted": True}


@router.post("/schedules/{task_id}/run")
def run_schedule_now(task_id: str, session: Session = Depends(get_session)):
    task = session.get(ScheduledTask, task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Tarefa agendada não encontrada.")
    try:
        return execute_scheduled_task(session, task)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

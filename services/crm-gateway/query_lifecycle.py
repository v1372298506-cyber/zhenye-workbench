"""Bounded in-memory work ownership. No CRM facts, payloads or credentials."""
from contextlib import contextmanager
from contextvars import ContextVar
import threading
import time

current_work=ContextVar('crm_work',default=None)

class WorkSignal:
    def __init__(self,deadline=float('inf')):
        self.event=threading.Event();self.deadline=deadline;self.registered=False;self.expires=0
    def is_set(self):return self.event.is_set()

class SharedSignal:
    def __init__(self,parent):self.parents=[parent];self.lock=threading.Lock()
    def add(self,parent):
        with self.lock:self.parents.append(parent)
    def is_set(self):
        with self.lock:return bool(self.parents) and all(parent is not None and parent.is_set() for parent in self.parents)
    @property
    def deadline(self):
        with self.lock:return max((parent.deadline if parent is not None else float('inf') for parent in self.parents if parent is None or not parent.is_set()),default=0)

def check_cancelled():
    signal=current_work.get()
    if signal is not None:
        from open_platform import OpenPlatformError
        if signal.is_set():raise OpenPlatformError(499,'OPEN_PLATFORM_QUERY_CANCELLED')
        if signal.deadline<=time.monotonic():raise OpenPlatformError(503,'OPEN_PLATFORM_SEARCH_QUERY_BUDGET')

def remaining_budget(limit):
    check_cancelled();signal=current_work.get()
    return max(0,min(limit,signal.deadline-time.monotonic())) if signal is not None else limit

class WorkRegistry:
    def __init__(self,capacity=512):self.capacity=capacity;self.items={};self.lock=threading.Lock()
    def _prune(self):
        now=time.monotonic()
        for key in [key for key,value in self.items.items() if not value.registered and value.expires<=now]:self.items.pop(key,None)
    @contextmanager
    def register(self,key,budget):
        from open_platform import OpenPlatformError
        with self.lock:
            self._prune();signal=self.items.get(key)
            if signal is not None and signal.registered:raise OpenPlatformError(400,'OPEN_PLATFORM_DUPLICATE_WORK_ID')
            if signal is None:
                if len(self.items)>=self.capacity:raise OpenPlatformError(503,'OPEN_PLATFORM_QUERY_QUEUE_FULL')
                signal=WorkSignal();self.items[key]=signal
            signal.registered=True;signal.deadline=time.monotonic()+min(40,max(.001,budget))
        token=current_work.set(signal)
        try:yield signal
        finally:
            signal.event.set()
            current_work.reset(token)
            with self.lock:
                if self.items.get(key) is signal:self.items.pop(key,None)
    def cancel(self,key):
        with self.lock:
            self._prune();signal=self.items.get(key)
            if signal is None:
                if len(self.items)>=self.capacity:return
                signal=WorkSignal();signal.expires=time.monotonic()+15;self.items[key]=signal
            signal.event.set()

registry=WorkRegistry()

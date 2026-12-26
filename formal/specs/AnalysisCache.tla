---- MODULE AnalysisCache ----
\* Single-flight analysis cache: one builder per cache key while a search runs,
\* waiters coalesce on that call, only successful results enter the cache and a
\* waiter is woken with the builder's result.
\*
\* Models apps/api/internal/analysis/service.go (sharedEngineState.begin /
\* finish, analysisCall.wait, analysisCache.set). Before configs model caching
\* an error result and dropping a coalesced waiter.
EXTENDS TLC

Keys == {"k1", "k2"}

CONSTANTS CacheOnError, PublishWaiter

VARIABLES cache, active, waiting, ready, result, seen

vars == <<cache, active, waiting, ready, result, seen>>

Init ==
  /\ cache = [k \in Keys |-> FALSE]
  /\ active = [k \in Keys |-> FALSE]
  /\ waiting = [k \in Keys |-> FALSE]
  /\ ready = [k \in Keys |-> FALSE]
  /\ result = [k \in Keys |-> "none"]
  /\ seen = [k \in Keys |-> "none"]

StartBuild(k) ==
  /\ k \in Keys
  /\ cache[k] = FALSE
  /\ active[k] = FALSE
  /\ waiting[k] = FALSE
  /\ active' = [active EXCEPT ![k] = TRUE]
  /\ UNCHANGED <<cache, waiting, ready, result, seen>>

Join(k) ==
  /\ k \in Keys
  /\ active[k] = TRUE
  /\ waiting[k] = FALSE
  /\ waiting' = [waiting EXCEPT ![k] = TRUE]
  /\ UNCHANGED <<cache, active, ready, result, seen>>

Finish(k, r) ==
  /\ k \in Keys
  /\ r \in {"ok", "err"}
  /\ active[k] = TRUE
  /\ active' = [active EXCEPT ![k] = FALSE]
  /\ result' = [result EXCEPT ![k] = r]
  /\ cache' = [cache EXCEPT ![k] = (r = "ok") \/ CacheOnError]
  /\ ready' = [ready EXCEPT ![k] = PublishWaiter /\ waiting[k]]
  /\ UNCHANGED <<waiting, seen>>

Collect(k) ==
  /\ k \in Keys
  /\ waiting[k] = TRUE
  /\ active[k] = FALSE
  /\ ready[k] = TRUE
  /\ waiting' = [waiting EXCEPT ![k] = FALSE]
  /\ ready' = [ready EXCEPT ![k] = FALSE]
  /\ seen' = [seen EXCEPT ![k] = result[k]]
  /\ UNCHANGED <<cache, active, result>>

Hit(k) ==
  /\ k \in Keys
  /\ cache[k] = TRUE
  /\ UNCHANGED vars

Next == \E k \in Keys :
  Hit(k) \/ StartBuild(k) \/ Join(k) \/ Collect(k) \/ \E r \in {"ok", "err"} : Finish(k, r)

Spec == Init /\ [][Next]_vars

CacheOnlySuccess == \A k \in Keys : cache[k] => result[k] = "ok"

WaitersNotLost == \A k \in Keys : (waiting[k] /\ ~active[k]) => ready[k]

====

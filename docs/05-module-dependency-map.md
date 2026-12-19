# 05 Module Dependency Map

```mermaid
graph LR
  classDef core fill:#1E3A8A,stroke:#60A5FA,color:#fff
  classDef opt fill:#16223A,stroke:#3A4D75,color:#E6EDF7
  classDef fut fill:#16223A,stroke:#F59E0B,color:#FBBF24,stroke-dasharray:4 3
  classDef svc fill:#0E1628,stroke:#14B8A6,color:#5EEAD4

  subgraph Core
    DASH[dashboard]:::core
    COURSES[courses]:::core
    SET[settings + Module Manager]:::core
  end
  subgraph Optional
    CAL[calendar]:::opt
    LP[lesson-planner]:::opt
    AI[ai-assistant]:::opt
    RES[resources]:::opt
    ASM[assessments]:::opt
    STU[students]:::opt
    DOC[documents]:::opt
    ANA[analytics]:::opt
    WS[workspace]:::opt
    PORT[portfolio]:::opt
    R2L[research-to-lesson]:::opt
    T2C[textbook-to-curriculum]:::opt
    LQR[lesson-reviewer]:::opt
    AUTO[auto-planner]:::opt
    DIFF[differentiation]:::opt
    OUT[outcome-mapper]:::opt
    CMAP[concept-maps]:::opt
    SUB[substitute-mode]:::opt
    PKG[course-packages]:::opt
    COMM[community]:::opt
  end

  CAL --> COURSES
  LP --> COURSES
  ASM --> COURSES
  STU --> COURSES
  ANA --> COURSES
  R2L --> AI & RES & LP
  T2C --> AI & RES & COURSES
  LQR --> AI & LP
  AUTO --> CAL & COURSES
  DIFF --> LP
  OUT --> COURSES
  SUB --> COURSES & LP
  PKG --> COURSES
  COMM --> PKG

  LP -.-> CAL & RES & AI
  ASM -.-> STU & OUT
  DOC -.-> LP & RES & ASM
  ANA -.-> ASM & STU & CAL
  PORT -.-> ANA & DOC & LP
  AUTO -.-> LP & AI
  DIFF -.-> STU & AI
  OUT -.-> LP & ASM
  CMAP -.-> COURSES & AI
  SUB -.-> STU & DOC & CAL
  LQR -.-> OUT
  DASH -.-> CAL & LP & ASM & WS

  subgraph Services[Shared services]
    S_DATA[(Data / DB)]:::svc
    S_EV{{Event bus}}:::svc
    S_FILES[Files]:::svc
    S_EXP[Export]:::svc
    S_SRCH[Search]:::svc
    S_NOTIF[Notifications]:::svc
    S_AI[AI gateway]:::svc
    S_BAK[Backup]:::svc
    S_JOBS[Jobs]:::svc
  end
  SET --> S_BAK & S_DATA
  COURSES --> S_DATA & S_EV & S_SRCH
  LP --> S_DATA & S_EXP & S_SRCH
  RES --> S_FILES & S_SRCH & S_JOBS
  DOC --> S_FILES & S_EXP
  AI & R2L & T2C & LQR --> S_AI
  ASM & STU --> S_DATA & S_EXP
  PKG --> S_FILES & S_JOBS
  DASH --> S_EV & S_NOTIF
```

Solid edges are `requires`; dashed edges are `optional`, where the feature degrades gracefully. Rules:
- The AI gateway is a **service**, usable only by modules that declare `ai:invoke` while `ai-assistant` (which owns provider settings) is enabled.
- Modules that use AI optionally hide their AI affordances when it is off.

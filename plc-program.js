/* The control program of the packing station in Structured Text. */
"use strict";

const PLC_PROGRAM = String.raw`PROGRAM PackingStation
(* Puts four parts into each box.
   The states follow PackML (ISA-TR88.00.02), with the official state numbers. *)

VAR_INPUT
    StartButton, StopButton, ResetButton : BOOL;
    EStopOk, DoorClosed   : BOOL;    // TRUE = safe
    PartAtStop, BoxInPlace : BOOL;
    AtPick, AtBox          : BOOL;   // ends of the slide
    GripperUp, GripperDown : BOOL;   // ends of the lift
    VacuumOk               : BOOL;
END_VAR

VAR_OUTPUT
    Air       : BOOL;                // main valve, without air nothing moves
    MoveToBox : BOOL;                // FALSE = back to the pick position
    MoveDown  : BOOL;                // FALSE = up
    Vacuum    : BOOL;
    PartBelt, BoxBelt  : BOOL;
    Green, Yellow, Red : BOOL;       // signal lamp
END_VAR

VAR CONSTANT
    CLEARING : INT := 1;   STOPPED   : INT := 2;   STARTING  : INT := 3;
    IDLE     : INT := 4;   SUSPENDED : INT := 5;   EXECUTE   : INT := 6;
    STOPPING : INT := 7;   ABORTING  : INT := 8;   ABORTED   : INT := 9;
    HOLDING  : INT := 10;  HELD      : INT := 11;  UNHOLDING : INT := 12;
    RESETTING : INT := 15;
    PARTS_PER_BOX : INT := 4;
END_VAR

VAR
    State : INT := STOPPED;
    Step  : INT := 10;
    Alarm : INT := 0;                // 1 = no vacuum, 2 = part lost
    PartsInBox, Boxes : INT;
    StartEdge, StopEdge, ResetEdge : R_TRIG;
    PartOff : F_TRIG;                // the vacuum has just let go of a part
    WaitTimer, VacuumTimer, ReleaseTimer, StartTimer : TON;
    Safe, Waiting : BOOL;
END_VAR

StartEdge(CLK := StartButton);
StopEdge(CLK := StopButton);
ResetEdge(CLK := ResetButton);

// Safety comes first, in every state
Safe := EStopOk AND DoorClosed;
IF NOT Safe AND State <> ABORTED THEN
    State := ABORTING;
END_IF;

// Stop works in every state in which the machine is on
IF StopEdge.Q THEN
    CASE State OF
        EXECUTE, SUSPENDED: State := STOPPING;       // finish the part first
        RESETTING, IDLE, STARTING, HOLDING, HELD, UNHOLDING: State := STOPPED;
    END_CASE;
END_IF;

// A part that comes off above the box falls into it. Count it here and not in a step:
// this is also right when an emergency stop or a leak comes in between.
PartOff(CLK := VacuumOk);
IF PartOff.Q AND AtBox AND BoxInPlace THEN
    PartsInBox := PartsInBox + 1;
END_IF;

CASE State OF
    ABORTING:
        PartBelt := FALSE;
        BoxBelt  := FALSE;
        State    := ABORTED;         // the vacuum stays on, so that the part does not fall

    ABORTED:
        IF ResetEdge.Q AND Safe THEN
            State := CLEARING;
        END_IF;

    CLEARING:
        Alarm := 0;
        State := STOPPED;

    STOPPED:
        PartBelt := FALSE;
        BoxBelt  := FALSE;
        IF ResetEdge.Q THEN
            State := RESETTING;
        END_IF;

    RESETTING:                       // home position
        MoveDown := FALSE;
        IF GripperUp AND VacuumOk THEN
            MoveToBox := TRUE;       // a part is still in the gripper: finish it after Start
            Step      := 50;
            State     := IDLE;
        ELSIF GripperUp THEN
            Vacuum    := FALSE;
            MoveToBox := FALSE;
            IF AtPick THEN
                Step  := 90;         // after Start, look at the box first
                State := IDLE;
            END_IF;
        END_IF;

    IDLE:
        BoxBelt := FALSE;
        IF StartEdge.Q THEN
            State := STARTING;
        END_IF;

    STARTING:                        // one second of yellow light warns people
        IF StartTimer.Q THEN
            State := EXECUTE;
        END_IF;

    HOLDING:
        MoveDown := FALSE;
        PartBelt := FALSE;
        BoxBelt  := FALSE;
        IF GripperUp THEN
            State := HELD;
        END_IF;

    HELD:
        IF ResetEdge.Q THEN
            State := UNHOLDING;
        END_IF;

    UNHOLDING:                       // try the part again
        Alarm     := 0;
        Vacuum    := FALSE;
        MoveToBox := FALSE;
        IF AtPick THEN
            Step  := 90;
            State := EXECUTE;
        END_IF;

    EXECUTE, SUSPENDED, STOPPING:
        PartBelt := State <> STOPPING;
        Waiting  := FALSE;

        CASE Step OF
            10:                      // wait for a part and a box with free space
                Waiting := NOT PartAtStop OR NOT BoxInPlace;
                IF State = STOPPING THEN
                    State := STOPPED;
                ELSIF NOT Waiting THEN
                    Step := 20;
                END_IF;
            20:                      // down to the part
                MoveDown := TRUE;
                IF GripperDown THEN Step := 30; END_IF;
            30:                      // suck
                Vacuum := TRUE;
                IF VacuumOk THEN
                    Step := 40;
                ELSIF VacuumTimer.Q THEN
                    Alarm := 1;
                    State := HOLDING;
                END_IF;
            40:                      // up
                MoveDown := FALSE;
                IF GripperUp THEN Step := 50; END_IF;
            50:                      // to the box
                MoveToBox := TRUE;
                Waiting   := AtBox AND NOT BoxInPlace;
                IF NOT VacuumOk THEN
                    Alarm := 2;
                    State := HOLDING;
                ELSIF AtBox AND BoxInPlace THEN
                    Step := 60;
                END_IF;
            60:                      // down into the box
                MoveDown := TRUE;
                IF NOT VacuumOk THEN
                    Alarm := 2;
                    State := HOLDING;
                ELSIF GripperDown THEN
                    Step := 70;
                END_IF;
            70:                      // let go
                Vacuum := FALSE;
                IF ReleaseTimer.Q AND NOT VacuumOk THEN Step := 80; END_IF;
            80:                      // up
                MoveDown := FALSE;
                IF GripperUp THEN Step := 90; END_IF;
            90:                      // back, and change a full box at the same time
                MoveToBox := FALSE;
                IF PartsInBox >= PARTS_PER_BOX AND NOT BoxInPlace THEN
                    PartsInBox := 0;                 // the full box has left
                    Boxes      := Boxes + 1;
                END_IF;
                BoxBelt := PartsInBox >= PARTS_PER_BOX OR NOT BoxInPlace;
                Waiting := AtPick AND BoxBelt;
                IF AtPick AND NOT BoxBelt THEN Step := 10; END_IF;
        END_CASE;

        // Waiting for more than three seconds is "Suspended", not a fault
        IF State = EXECUTE AND WaitTimer.Q THEN State := SUSPENDED; END_IF;
        IF State = SUSPENDED AND NOT Waiting THEN State := EXECUTE; END_IF;
        IF State = STOPPING AND WaitTimer.Q THEN State := STOPPED; END_IF;
END_CASE;

// Timers
StartTimer(IN := State = STARTING, PT := T#1s);
WaitTimer(IN := Waiting AND (State = EXECUTE OR State = STOPPING), PT := T#3s);
VacuumTimer(IN := Step = 30 AND State <> HOLDING AND State <> HELD, PT := T#800ms);
ReleaseTimer(IN := Step = 70, PT := T#200ms);

// Outputs that depend only on the state
Air := Safe AND State <> ABORTED AND State <> STOPPED AND State <> IDLE;
Green  := State = EXECUTE OR State = STOPPING;
Yellow := State = STARTING OR State = SUSPENDED OR State = IDLE OR State = RESETTING;
Red    := State = ABORTED OR State = HOLDING OR State = HELD;

END_PROGRAM
`;

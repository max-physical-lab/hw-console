"""Routines: a motion planned before it is run. A generator (generators.py) and its parameters are compiled (compile.py) into a Routine (model.py):
an immutable table of offsets about home at an even spacing, one column per axis, with an id that is the hash of its numbers. A saved routine
(store.py) is the compiled one: its id also covers the stamp it was judged under. registry.py answers the `routines` verbs (rows.py) on a served machine;
the machine gives its axes, its judge of a table and where the folder is. The page is web/control/script/."""

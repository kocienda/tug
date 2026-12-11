A prompt offer that names its project carries it on its code:

```tugprompt project=/work/eucit
Read `briefs/fold-rail-brief.md` and fix
the fold rail.
```

A quoted project with a space and an ampersand in it:

```tugprompt project="/work/my app & co"
Do <it>.
```

A prompt offer that names no project is left as it is:

```tugprompt
Run the tests.
```

A relative project names nothing:

```tugprompt project=eucit
Run the tests.
```

Another language's project attribute is not read:

```text project=/work/eucit
Run the tests.
```

An unclosed prompt at the end of the document still carries its project:

```tugprompt project=/work/eucit
Read the brief and

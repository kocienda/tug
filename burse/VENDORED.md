# burse, as Tug carries it

This folder is burse's source, copied from https://github.com/kocienda/burse at
commit `852345c6ddad90d2c79aca5d69b99f37d565be11`: `src/`, `include/`,
`share/`, the `Makefile` and `LICENSE`, and nothing else.

**Never change a file here.** A fix to burse is made in burse's repository,
and reaches Tug by copying the five again at a newer commit and changing the
commit above. `tugrust/scripts/burse.sh` is `share/burse.sh`, copied unedited
too, and `tugrust/scripts/build-burse.sh` builds the program.

```sh
git -C <burse> archive <commit> src include share Makefile LICENSE | tar -x -C burse
cp burse/share/burse.sh tugrust/scripts/burse.sh
```

What burse is, and how Tug asks it: [DEVELOPING.md](../DEVELOPING.md#burse).

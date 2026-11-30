# Templates

Project templates for `waves project new <name> -Template <template>`. Each folder here is one template.

```
waves template list              what's here (and what you have installed)
waves template install Web       install one
waves project new MySite -Template Web
```

## What a template folder holds

A `Template.wproj`, plus the files a new project starts with:

```
Web/
  Template.wproj      what the template is (below)
  Settings.wproj      the project's settings; {{name}} becomes the project's name
  src/main.waves
  libs/               libraries the template ships itself (optional)
  setup.waves         run once when a project is made (optional)
```

```
Web
{
    description = Web project for static pages with waves
    version = 0.1
    wavesVersion >= 0.0.1
    libs = {
        Http
    }
    setup = setup.waves
    exclude = {
        notes.txt
    }
}
```

- `libs`: copied into the new project's `libs/`. The template's own `libs/<name>` is used if it has one; otherwise it's the installed library, and one that isn't installed can be installed from this repository right then. Libraries they import come along too.
- `setup`: a `.waves` script run once inside the new project, with the project's name as `args[0]`. It isn't copied into the project. If it fails, the project isn't created.
- `exclude`: files and folders left out of the project, as paths from the template's root (`*` matches within a name, `**` across folders). `Template.wproj`, the setup script, `bin/` and `build/` are always left out.
- Anything the template doesn't ship (`Settings.wproj`, `src/`) comes from the default `waves project new` project.

## Making one

```
waves template new Web               an empty template in ./Web
waves template from MySite Web       or turn an existing project into ./Web
waves template test ./Web -Run       make a throwaway project from it, build it, run it
waves template install ./Web         install it locally
```

To publish it, add the folder here.

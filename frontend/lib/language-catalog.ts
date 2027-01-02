import {
  CODE_PLAYPAD_RUNTIME_VERSION,
  DART_WASM_RUNTIME_VERSION,
  GO_TOOLCHAIN_VERSION,
  KOTLIN_WASM_RUNTIME_VERSION,
  PHP_WASM_RUNTIME_VERSION,
  PYODIDE_RUNTIME_VERSION,
  RUBY_WASM_RUNTIME_VERSION,
  SCALA_WASM_RUNTIME_VERSION,
  SQLJS_RUNTIME_VERSION,
  SWIFT_WASM_RUNTIME_VERSION,
  TYPESCRIPT_RUNTIME_VERSION,
  WEBR_RUNTIME_VERSION,
} from "./code-lab-runtime";

export interface LanguageEntry {
  displayName: string;
  id: string;
  category: string;
  fileExtensions: readonly string[];
  syntaxHighlightingId: string;
  editorMode: "javascript" | "html" | "css" | "python" | "sql" | "json" | "plain";
  executionSupported: boolean;
  executionEngine: "browser-worker" | "typescript-worker" | "pyodide" | "browser-wasm" | "html-preview" | null;
  backendExecutionSupported: boolean;
  runtimeVersion: string | null;
  securityRestrictions: string;
  documentationUrl: string;
}

const languageGroups = [
  {
    category: "Web languages",
    names: "HTML|CSS|JavaScript|TypeScript|JSX|TSX|SCSS|Sass|Less|Stylus|XHTML|SVG|MathML|XML",
  },
  {
    category: "Web frameworks and functional languages",
    names: "Astro|Dart|Clojure|ClojureScript|PureScript|Elm|Reason|ReScript",
  },
  {
    category: "General-purpose programming",
    names: "Python|Java|C|C++|C#|C#.NET|PHP|Ruby|Go|Rust|Kotlin|Scala|Swift|Elixir|Erlang|Perl|Lua|R|F#|Groovy|Haskell|OCaml|Crystal|Nim|Zig|D|Julia",
  },
  {
    category: "Additional programming languages",
    names: "V|Odin|Pony|Ballerina|Vala|Hack|Q#|Solidity|Move|Assembly|Fortran|COBOL|Ada|Pascal|Delphi|Object Pascal|Smalltalk|Scheme|Common Lisp|Racket|Forth",
  },
  {
    category: "Database and query languages",
    names: "SQL|PL/SQL|T-SQL|PL/pgSQL|SQL/PSM|GraphQL SDL|SPARQL|Cypher|Gremlin|Datalog|PartiQL|N1QL|AQL|SurrealQL|CQL|InfluxQL|Flux|PromQL|KQL|SPL",
  },
  {
    category: "Shell languages",
    names: "Bash|Shell Script|PowerShell|Zsh|Fish Shell|AWK|Tcl",
  },
  {
    category: "Configuration languages",
    names: "YAML|JSON|JSON5|JSONC|TOML|HCL|Nix|Starlark|Dhall|CUE|Jsonnet",
  },
  {
    category: "Markup and documentation",
    names: "Markdown|MDX|Pug|Haml|Slim|Gherkin|Protocol Buffers|Web IDL|ASN.1|XSD|DTD|Relax NG",
  },
  {
    category: "Security and policy languages",
    names: "Rego|YARA|Sigma|Suricata Rules|XPath|XQuery",
  },
  {
    category: "Graphics and compute",
    names: "GLSL|WGSL|HLSL|OpenCL C|Processing|WebAssembly Text (WAT)|G-code",
  },
  {
    category: "Data science and analytics",
    names: "MATLAB|SAS|Stata|DAX|MDX (Multidimensional Expressions)|SPSS Syntax",
  },
  {
    category: "Data transformation",
    names: "JSONata|jq|JMESPath",
  },
  {
    category: "Template languages",
    names: "Liquid|Handlebars|EJS|ERB|Twig|Jinja|Mustache|Velocity|FreeMarker",
  },
  {
    category: "Publishing and typesetting",
    names: "XSLT|PostScript|LaTeX",
  },
] as const;

const idOverrides: Readonly<Record<string, string>> = {
  "C#": "csharp",
  "C#.NET": "csharp-dotnet",
  "C++": "cpp",
  "F#": "fsharp",
  "Q#": "qsharp",
  "GraphQL SDL": "graphql-sdl",
  "MDX (Multidimensional Expressions)": "mdx-query",
  "WebAssembly Text (WAT)": "wat",
  "OpenCL C": "opencl-c",
  "Protocol Buffers": "protocol-buffers",
  "Web IDL": "web-idl",
  "ASN.1": "asn1",
  "Relax NG": "relax-ng",
  "Suricata Rules": "suricata-rules",
  "G-code": "gcode",
  "Shell Script": "shell-script",
  "Common Lisp": "common-lisp",
  "Object Pascal": "object-pascal",
  "SQL/PSM": "sql-psm",
  "PL/SQL": "plsql",
  "T-SQL": "tsql",
  "PL/pgSQL": "plpgsql",
  "InfluxQL": "influxql",
  "Fish Shell": "fish-shell",
  "SPSS Syntax": "spss-syntax",
};

const extensionById: Readonly<Record<string, readonly string[]>> = {
  html: [".html", ".htm"],
  css: [".css"],
  javascript: [".js", ".mjs", ".cjs"],
  typescript: [".ts", ".mts", ".cts"],
  jsx: [".jsx"],
  tsx: [".tsx"],
  scss: [".scss"],
  sass: [".sass"],
  less: [".less"],
  stylus: [".styl"],
  xhtml: [".xhtml"],
  xml: [".xml"],
  svg: [".svg"],
  mathml: [".mml"],
  astro: [".astro"],
  dart: [".dart"],
  clojure: [".clj", ".cljc", ".edn"],
  clojurescript: [".cljs", ".cljc"],
  purescript: [".purs"],
  elm: [".elm"],
  reason: [".re", ".rei"],
  rescript: [".res", ".resi"],
  python: [".py", ".pyw"],
  java: [".java"],
  c: [".c", ".h"],
  cpp: [".cpp", ".cc", ".cxx", ".hpp"],
  csharp: [".cs"],
  "csharp-dotnet": [".cs"],
  php: [".php"],
  ruby: [".rb"],
  go: [".go"],
  rust: [".rs"],
  kotlin: [".kt", ".kts"],
  scala: [".scala", ".sc"],
  swift: [".swift"],
  elixir: [".ex", ".exs"],
  erlang: [".erl", ".hrl"],
  perl: [".pl", ".pm"],
  lua: [".lua"],
  r: [".r", ".R"],
  fsharp: [".fs", ".fsi", ".fsx"],
  groovy: [".groovy", ".gvy"],
  haskell: [".hs", ".lhs"],
  ocaml: [".ml", ".mli"],
  crystal: [".cr"],
  nim: [".nim"],
  zig: [".zig"],
  d: [".d"],
  julia: [".jl"],
  v: [".v"],
  odin: [".odin"],
  pony: [".pony"],
  ballerina: [".bal"],
  vala: [".vala", ".vapi"],
  hack: [".hack"],
  qsharp: [".qs"],
  solidity: [".sol"],
  move: [".move"],
  assembly: [".asm", ".s"],
  fortran: [".f", ".f90", ".f95"],
  cobol: [".cob", ".cbl"],
  ada: [".adb", ".ads"],
  pascal: [".pas"],
  delphi: [".pas", ".dpr"],
  "object-pascal": [".pas"],
  smalltalk: [".st"],
  scheme: [".scm", ".ss"],
  "common-lisp": [".lisp", ".lsp"],
  racket: [".rkt"],
  forth: [".fth", ".4th"],
  sql: [".sql"],
  plsql: [".pls", ".sql"],
  tsql: [".sql"],
  plpgsql: [".sql"],
  "sql-psm": [".sql"],
  "graphql-sdl": [".graphql", ".gql"],
  sparql: [".rq", ".sparql"],
  cypher: [".cypher", ".cql"],
  gremlin: [".gremlin"],
  datalog: [".dl"],
  partiql: [".sql"],
  n1ql: [".n1ql"],
  aql: [".aql"],
  surrealql: [".surql"],
  cql: [".cql"],
  influxql: [".sql"],
  flux: [".flux"],
  promql: [".promql"],
  kql: [".kql"],
  spl: [".spl"],
  bash: [".sh", ".bash"],
  "shell-script": [".sh"],
  powershell: [".ps1", ".psm1"],
  zsh: [".zsh"],
  "fish-shell": [".fish"],
  awk: [".awk"],
  tcl: [".tcl"],
  yaml: [".yaml", ".yml"],
  json: [".json"],
  json5: [".json5"],
  jsonc: [".jsonc"],
  toml: [".toml"],
  hcl: [".hcl", ".tf"],
  nix: [".nix"],
  starlark: [".bzl", ".star"],
  dhall: [".dhall"],
  cue: [".cue"],
  jsonnet: [".jsonnet", ".libsonnet"],
  markdown: [".md", ".markdown"],
  mdx: [".mdx"],
  pug: [".pug"],
  haml: [".haml"],
  slim: [".slim"],
  gherkin: [".feature"],
  "protocol-buffers": [".proto"],
  "web-idl": [".webidl"],
  asn1: [".asn", ".asn1"],
  xsd: [".xsd"],
  dtd: [".dtd"],
  "relax-ng": [".rng", ".rnc"],
  rego: [".rego"],
  yara: [".yar", ".yara"],
  sigma: [".yml"],
  "suricata-rules": [".rules"],
  xpath: [".xpath"],
  xquery: [".xq", ".xquery"],
  glsl: [".glsl", ".vert", ".frag"],
  wgsl: [".wgsl"],
  hlsl: [".hlsl"],
  "opencl-c": [".cl"],
  processing: [".pde"],
  wat: [".wat"],
  gcode: [".gcode", ".nc"],
  matlab: [".m"],
  sas: [".sas"],
  stata: [".do", ".ado"],
  dax: [".dax"],
  "mdx-query": [".mdx"],
  "spss-syntax": [".sps"],
  jsonata: [".jsonata"],
  jq: [".jq"],
  jmespath: [".jmespath"],
  liquid: [".liquid"],
  handlebars: [".hbs", ".handlebars"],
  ejs: [".ejs"],
  erb: [".erb"],
  twig: [".twig"],
  jinja: [".jinja", ".j2"],
  mustache: [".mustache"],
  velocity: [".vm"],
  freemarker: [".ftl"],
  xslt: [".xsl", ".xslt"],
  postscript: [".ps", ".eps"],
  latex: [".tex"],
};

const editorModeById: Readonly<Record<string, LanguageEntry["editorMode"]>> = {
  javascript: "javascript",
  typescript: "javascript",
  jsx: "javascript",
  tsx: "javascript",
  html: "html",
  xhtml: "html",
  css: "css",
  python: "python",
  sql: "sql",
  json: "json",
};

const backendExecutionLanguageIds = new Set([
  "python", "java", "c", "cpp", "csharp", "php", "go", "rust", "ruby", "r", "kotlin", "scala", "dart", "swift",
]);

const documentationUrls: Readonly<Record<string, string>> = {
  html: "https://developer.mozilla.org/docs/Web/HTML",
  css: "https://developer.mozilla.org/docs/Web/CSS",
  javascript: "https://developer.mozilla.org/docs/Web/JavaScript",
  xml: "https://developer.mozilla.org/docs/Web/XML",
  clojure: "https://clojure.org/guides/getting_started",
  typescript: "https://www.typescriptlang.org/docs/",
  python: "https://docs.python.org/3/",
  java: "https://docs.oracle.com/en/java/",
  go: "https://go.dev/doc/",
  rust: "https://doc.rust-lang.org/book/",
  sql: "https://www.postgresql.org/docs/current/sql.html",
  json: "https://www.json.org/json-en.html",
  markdown: "https://www.markdownguide.org/",
  php: "https://www.php.net/docs.php",
  ruby: "https://www.ruby-lang.org/en/documentation/",
  swift: "https://www.swift.org/documentation/",
};

function languageId(name: string): string {
  return (
    idOverrides[name] ??
    name
      .toLowerCase()
      .replace(/\([^)]*\)/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
  );
}

export const languageCatalog: readonly LanguageEntry[] = languageGroups.flatMap(({ category, names }) =>
  names.split("|").map((displayName) => {
    const id = languageId(displayName);
    const executionEngine = id === "python"
      ? "pyodide"
      : id === "typescript" ? "typescript-worker"
      : id === "html" || id === "css" ? "html-preview"
      : ["sql", "php", "r", "ruby", "c", "cpp", "csharp", "swift", "kotlin", "go", "rust", "scala", "dart"].includes(id) ? "browser-wasm"
      : ["javascript", "java"].includes(id) ? "browser-worker" : null;
    return {
      displayName,
      id,
      category,
      fileExtensions: extensionById[id] ?? [],
      syntaxHighlightingId: id,
      editorMode: editorModeById[id] ?? "plain",
      executionSupported: executionEngine !== null,
      executionEngine,
      backendExecutionSupported: backendExecutionLanguageIds.has(id),
      runtimeVersion: id === "python" ? PYODIDE_RUNTIME_VERSION
        : id === "typescript" ? TYPESCRIPT_RUNTIME_VERSION
        : id === "java" ? "25"
        : id === "sql" ? SQLJS_RUNTIME_VERSION
        : id === "php" ? PHP_WASM_RUNTIME_VERSION
        : id === "r" ? WEBR_RUNTIME_VERSION
        : id === "ruby" ? RUBY_WASM_RUNTIME_VERSION
        : ["c", "cpp", "csharp", "rust"].includes(id) ? CODE_PLAYPAD_RUNTIME_VERSION
        : id === "go" ? GO_TOOLCHAIN_VERSION
        : id === "swift" ? SWIFT_WASM_RUNTIME_VERSION
        : id === "kotlin" ? KOTLIN_WASM_RUNTIME_VERSION
        : id === "scala" ? SCALA_WASM_RUNTIME_VERSION
        : id === "dart" ? DART_WASM_RUNTIME_VERSION
        : null,
      securityRestrictions: executionEngine
        ? backendExecutionLanguageIds.has(id)
          ? id === "swift"
            ? "When the Flask sandbox service is configured, runs in Linux Swift 6. macOS/iOS SDKs, Apple frameworks, simulators, and signing need a dedicated macOS runner. Without the service, the existing browser WebAssembly toolchain is available."
            : "Uses the queued Flask runner when configured: fresh network-disabled Docker containers with read-only root filesystems, a non-root user, and CPU, memory, PID, compile, run, and output limits. The existing browser runtime remains available as a local fallback."
          : id === "java"
          ? "Compiles and runs Java locally with a pinned WebAssembly toolchain. No remote compiler is used; browser memory is not hard-capped and this is not a hostile-code sandbox."
          : ["c", "cpp", "csharp", "go", "rust"].includes(id)
          ? id === "go"
            ? "Compiles and runs Go 1.27 in a browser Worker with a pinned WebAssembly toolchain served by this app. Input is prefilled; the first run downloads the compiler assets."
            : id === "rust"
            ? "Compiles and runs Rust in a browser Worker using an experimental WebAssembly toolchain. Input is prefilled; the first run downloads compiler assets."
            : `Compiles and runs ${displayName} in a browser Worker using WebAssembly. Input is prefilled; the first run downloads compiler assets. No remote compile service receives the source.`
          : id === "swift"
          ? "Compiles and runs Swift in a browser Worker using WebAssembly. The first run downloads a large compiler toolchain; macros and interactive input are unavailable."
          : id === "kotlin"
          ? "Compiles and runs Kotlin in a browser Worker using WebAssembly. Requires a browser with WasmGC; stdin is supplied before execution."
          : id === "scala"
          ? "Compiles and runs Scala 3 in a browser Worker using WebAssembly. Requires Chrome or Edge 137+ with JSPI; stdin is supplied before execution."
          : id === "dart"
          ? "Compiles and runs Dart locally with the DartPad WebAssembly SDK inside a sandboxed browser frame."
          : id === "html" || id === "css"
          ? "Renders HTML/CSS in a sandboxed browser preview on this device. The preview has no access to the Code Lab page's origin."
          : id === "sql"
          ? "Runs SQL against a fresh in-memory SQLite database in a browser Worker. No remote database receives source or input."
          : id === "php" || id === "r" || id === "ruby"
          ? `Runs locally in a browser Worker with a pinned ${displayName} WebAssembly runtime. No remote compiler is used; browser memory is not hard-capped and this is not a hostile-code sandbox.`
          : id === "typescript"
          ? "Transpiles TypeScript locally in a browser Worker and runs the JavaScript there; semantic type checking and imported modules are not supported. No remote compiler is used; browser memory is not hard-capped and this is not a hostile-code sandbox."
          : "Runs in a browser Worker on this device. No remote compiler is used; browser memory is not hard-capped and this is not a hostile-code sandbox."
        : "Execution is unavailable for this language. Code stays in this browser unless you save it locally or download it.",
      documentationUrl:
        documentationUrls[id] ?? `https://devdocs.io/#q=${encodeURIComponent(displayName)}`,
    };
  }),
);

export const languageCategories = [...new Set(languageCatalog.map(({ category }) => category))];

export function getStarterCode(languageId: string): string {
  const starters: Readonly<Record<string, string>> = {
    python: '# Python compiler (interpreter)\n# Write and run Python in the IT Club Code Lab.\n\nprint("Hello, IT Club!")\n',
    javascript: 'const message = "Hello, IT Club!";\nconsole.log(message);\n',
    typescript: 'const message: string = "Hello, IT Club!";\nconsole.log(message);\n',
    java: 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("Hello, IT Club!");\n  }\n}\n',
    c: '#include <stdio.h>\n\nint main(void) {\n  puts("Hello, IT Club!");\n  return 0;\n}\n',
    cpp: '#include <iostream>\n\nint main() {\n  std::cout << "Hello, IT Club!\\n";\n  return 0;\n}\n',
    csharp: 'using System;\n\nclass Program {\n  static void Main() {\n    Console.WriteLine("Hello, IT Club!");\n  }\n}\n',
    php: '<?php\necho "Hello, IT Club!\\n";\n',
    swift: 'print("Hello, IT Club!")\n',
    kotlin: 'fun main() {\n  println("Hello, IT Club!")\n}\n',
    go: 'package main\n\nimport "fmt"\n\nfunc main() {\n  fmt.Println("Hello, IT Club!")\n}\n',
    rust: 'fn main() {\n  println!("Hello, IT Club!");\n}\n',
    scala: 'object Main extends App {\n  println("Hello, IT Club!")\n}\n',
    dart: 'void main() {\n  print("Hello, IT Club!");\n}\n',
    r: 'cat("Hello, IT Club!\\n")\n',
    ruby: 'puts "Hello, IT Club!"\n',
    jsx: 'export default function App() {\n  return <h1>Hello, IT Club!</h1>;\n}\n',
    tsx: 'export default function App() {\n  return <h1>Hello, IT Club!</h1>;\n}\n',
    html: '<!doctype html>\n<html lang="en">\n  <body>\n    <h1>Hello, IT Club!</h1>\n  </body>\n</html>\n',
    css: 'body {\n  font-family: system-ui, sans-serif;\n  padding: 2rem;\n  color: #1d2733;\n}\n\nh1 {\n  color: #2762ca;\n}\n',
    sql: "SELECT 'Hello, IT Club!' AS message;\n",
    json: '{\n  "message": "Hello, IT Club!"\n}\n',
  };

  return starters[languageId] ?? "";
}

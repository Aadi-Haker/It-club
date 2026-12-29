import { describe, expect, it } from "vitest";
import { getStarterCode, languageCatalog, languageCategories } from "./language-catalog";

describe("language catalog", () => {
  it("includes every requested language with unique identifiers", () => {
    const requestedLanguages = [
      "HTML", "CSS", "JavaScript", "TypeScript", "JSX", "TSX", "SCSS", "Sass", "Less", "Stylus", "XHTML", "SVG", "MathML", "XML",
      "Astro", "Dart", "Clojure", "ClojureScript", "PureScript", "Elm", "Reason", "ReScript",
      "Python", "Java", "C", "C++", "C#", "C#.NET", "PHP", "Ruby", "Go", "Rust", "Kotlin", "Scala", "Swift", "Elixir", "Erlang", "Perl", "Lua", "R", "F#", "Groovy", "Haskell", "OCaml", "Crystal", "Nim", "Zig", "D", "Julia",
      "V", "Odin", "Pony", "Ballerina", "Vala", "Hack", "Q#", "Solidity", "Move", "Assembly", "Fortran", "COBOL", "Ada", "Pascal", "Delphi", "Object Pascal", "Smalltalk", "Scheme", "Common Lisp", "Racket", "Forth",
      "SQL", "PL/SQL", "T-SQL", "PL/pgSQL", "SQL/PSM", "GraphQL SDL", "SPARQL", "Cypher", "Gremlin", "Datalog", "PartiQL", "N1QL", "AQL", "SurrealQL", "CQL", "InfluxQL", "Flux", "PromQL", "KQL", "SPL",
      "Bash", "Shell Script", "PowerShell", "Zsh", "Fish Shell", "AWK", "Tcl",
      "YAML", "JSON", "JSON5", "JSONC", "TOML", "HCL", "Nix", "Starlark", "Dhall", "CUE", "Jsonnet",
      "Markdown", "MDX", "Pug", "Haml", "Slim", "Gherkin", "Protocol Buffers", "Web IDL", "ASN.1", "XSD", "DTD", "Relax NG",
      "Rego", "YARA", "Sigma", "Suricata Rules", "XPath", "XQuery",
      "GLSL", "WGSL", "HLSL", "OpenCL C", "Processing", "WebAssembly Text (WAT)", "G-code",
      "MATLAB", "SAS", "Stata", "DAX", "MDX (Multidimensional Expressions)", "SPSS Syntax",
      "JSONata", "jq", "JMESPath",
      "Liquid", "Handlebars", "EJS", "ERB", "Twig", "Jinja", "Mustache", "Velocity", "FreeMarker",
      "XSLT", "PostScript", "LaTeX",
    ];

    expect(languageCatalog).toHaveLength(154);
    expect(new Set(languageCatalog.map(({ id }) => id)).size).toBe(languageCatalog.length);
    expect(languageCatalog.map(({ displayName }) => displayName).sort()).toEqual(requestedLanguages.sort());

    expect(languageCategories).toHaveLength(14);
    expect(languageCatalog.find(({ displayName }) => displayName === "Clojure")?.fileExtensions).toContain(".clj");
    expect(languageCatalog.find(({ displayName }) => displayName === "XML")?.fileExtensions).toContain(".xml");
  });

  it("enables the local Python, JavaScript, TypeScript, and Java execution adapters", () => {
    expect(languageCatalog.filter((language) => language.executionSupported).map(({ id }) => id).sort())
      .toEqual(["java", "javascript", "python", "typescript"]);

    for (const language of languageCatalog) {
      expect(language.id).toBeTruthy();
      expect(language.category).toBeTruthy();
      expect(Array.isArray(language.fileExtensions)).toBe(true);
      expect(language.syntaxHighlightingId).toBeTruthy();
      if (language.id === "python") {
        expect(language).toMatchObject({ executionSupported: true, executionEngine: "pyodide", runtimeVersion: "0.29.3" });
      } else if (language.id === "javascript") {
        expect(language).toMatchObject({ executionSupported: true, executionEngine: "browser-worker", runtimeVersion: null });
      } else if (language.id === "typescript") {
        expect(language).toMatchObject({ executionSupported: true, executionEngine: "typescript-worker", runtimeVersion: "5.9.3" });
      } else if (language.id === "java") {
        expect(language).toMatchObject({ executionSupported: true, executionEngine: "browser-worker", runtimeVersion: "25" });
      } else {
        expect(language).toMatchObject({ executionSupported: false, executionEngine: null, runtimeVersion: null });
        expect(language.securityRestrictions).toContain("Execution is unavailable");
      }
      expect(() => new URL(language.documentationUrl)).not.toThrow();
    }
  });

  it("provides useful editable starters for common languages and an empty editor otherwise", () => {
    expect(getStarterCode("python")).toContain("Hello, IT Club!");
    expect(getStarterCode("html")).toContain("<!doctype html>");
    expect(getStarterCode("julia")).toBe("");
  });

  it("provides starter code for all 18 languages on the legacy Code Lab cards", () => {
    const starterLanguageIds = [
      "python", "javascript", "sql", "html", "java", "c", "cpp", "csharp", "php", "swift", "kotlin", "typescript",
      "go", "rust", "scala", "dart", "r", "ruby",
    ];

    for (const languageId of starterLanguageIds) {
      expect(getStarterCode(languageId), `${languageId} starter`).not.toBe("");
    }
  });
});
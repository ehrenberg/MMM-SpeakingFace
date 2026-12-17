import css from "@eslint/css";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import js from "@eslint/js";
import markdown from "@eslint/markdown";
import stylistic from "@stylistic/eslint-plugin";

export default defineConfig([
	globalIgnores(["node_modules/", "model/"]),
	{ files: ["**/*.css"], plugins: { css }, language: "css/css", extends: ["css/recommended"], rules: { "css/use-baseline": "off" } },
	{
		files: ["**/*.js", "**/*.mjs"],
		languageOptions: {
			ecmaVersion: "latest",
			globals: {
				...globals.browser,
				...globals.node,
				Log: "readonly",
				MM: "readonly",
				Module: "readonly"
			}
		},
		plugins: { js, stylistic },
		extends: ["js/recommended", "stylistic/recommended"],
		rules: {
			"stylistic/indent": ["error", "tab"],
			"stylistic/no-tabs": "off",
			"stylistic/semi": ["error", "always"],
			"stylistic/brace-style": ["error", "1tbs", { allowSingleLine: true }],
			"stylistic/comma-dangle": ["error", "never"],
			"stylistic/arrow-parens": ["error", "always"],
			"stylistic/max-statements-per-line": ["error", { max: 2 }],
			"stylistic/quotes": ["error", "double"],
			"stylistic/operator-linebreak": "off",
			"stylistic/multiline-ternary": "off"
		}
	},
	{ files: ["**/*.md"], plugins: { markdown }, language: "markdown/gfm", extends: ["markdown/recommended"] }
]);

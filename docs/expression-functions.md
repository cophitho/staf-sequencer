# Expression functions

Generated from `src/shared/expr/functions/*.ts` by `src/shared/expr/docs.ts`. Do not edit by hand.
Semantics follow NI's public TestStand documentation (saved under `NI docs: expr/`).
Each function has a table-driven case file in `src/shared/expr/cases/<Name>.json`.

## Syntax summary

- Precedence, lowest first: `,` (and `;`); assignment `= += -= *= /= %= &= ^= |= <<= >>=` (right); `? :` (right);
  `||`; `&&`; `|` `OR`; `^` `XOR`; `&` `AND`; `==` `!=` `<>`; `<` `>` `<=` `>=`; `..` (array ranges); `<<` `>>`;
  `+` `-`; `*` `/` `%` `MOD`; unary `++` `--` `+` `-` `~` `!` `NOT` `&` (reference) `*` (dereference); postfix `[]` `()` `.` `->`.
- `^` is bitwise XOR (use `Pow()` for powers). `=` is assignment, never comparison. `AND`, `OR`, `XOR`, `NOT` are bitwise; on Booleans they give Booleans.
- Constants: `1.23e-4`, `1234`, `0x1234`, `0b1011` (32-bit, held as doubles), `1234i64`, `1234ui64` (exact 64-bit), `True`, `False`,
  `Nothing`, `PI`, `NAN`, `IND`, `INF`, colour constants such as `tsRed`, strings `"a\tb"` and unescaped `@"C:\temp"`, arrays `{1, 2, 3}`.
- Comments: `// line`, `' line`, `/* block */`. Names, keywords and functions are case-insensitive.
- Comparisons: strings compare case-insensitively; a string against a number is converted to a number; non-zero doubles compare to 14 significant digits; `NAN == IND`.
- Lookups: `Locals.x`, `Locals.arr[2]`, `Locals.grid[1][2]` or `[1, 2]`, `RunState.Sequence.Main["Step Name"]`, `Locals.arr[1..3]`, `Enums.Type.Value`.
- Assignment converts between types where TestStand does (number to string and back); containers need matching subproperties; arrays resize to the source.
- `#NoValidation(expr)` turns off edit-time checking for `expr`; a bare `#NoValidation` turns it off for the rest of the expression.

## Functions

84 functions: Array 13, Numeric 21, Other 13, Property 5, String 24, Switching 5, Time 3.

| Name | Group | Signature | Notes |
|---|---|---|---|
| Contains | Array | `Boolean Contains(Array array, PropertyObject object, Boolean caseSensitive = True)` | True when the value is an element of the array. Accepts array properties and array constants. |
| FindIndex | Array | `String FindIndex(Array array, PropertyObject object, Boolean caseSensitive = True)` | Index string "[i][j]" of the first match (with the array's lower bounds), or "" when not found. |
| FindOffset | Array | `Number FindOffset(Array array, PropertyObject object, Boolean caseSensitive = True)` | Row-major offset of the first match, or -1. |
| GetArrayBounds | Array | `Number GetArrayBounds(Array array, [Out] String lowerBounds, [Out] String upperBounds)` | Writes "[i][j]" bound strings to the two output properties; returns 0. An empty 1-D array has upper "[-1]". |
| GetNumElements | Array | `Number GetNumElements(Array array)` | Total number of elements across all dimensions. |
| IndexToOffset | Array | `Number IndexToOffset(Array array, String index)` | Row-major offset of an index string such as "[1][2]". |
| InsertElements | Array | `InsertElements(Array array, String index, Number numElements)` | Inserts default-valued elements (False, 0, "", Nothing, empty container) at "[x]"; returns 0. |
| OffsetToIndex | Array | `String OffsetToIndex(Array array, Number offset)` | Index string "[i][j]" of a row-major offset. |
| RemoveElements | Array | `RemoveElements(Array array, String index, Number numElements)` | Removes numElements elements starting at "[x]", including that element; returns 0. |
| SetArrayBounds | Array | `Number SetArrayBounds(Array array, String lowerBounds, String upperBounds)` | Redimensions the array; may change the number of dimensions. New elements get default values. Returns 0. |
| SetElements | Array | `SetElements(Array array, PropertyObject value, [String range])` | Assigns the value to every element, or to the elements in a range such as "[0..2]". Returns 0. |
| SetNumElements | Array | `Number SetNumElements(Array array, Number numElements)` | Resizes a one-dimensional array, keeping the lower bound and the elements that fit. Returns 0. |
| Sort | Array | `Array Sort(Array array, Boolean inPlace, Boolean stable = False, Boolean caseSensitive = True)` | Sorts numbers, strings or Booleans ascending. inPlace=True changes and returns the array; otherwise returns a sorted copy. The sort is always stable. |
| Abs | Numeric | `Number Abs(Number number)` | Absolute value; 64-bit integers stay exact. |
| ACos | Numeric | `Number ACos(Number number)` | Arc cosine in radians; IND (NaN) outside [-1, 1]. |
| Asc | Numeric | `Number Asc(String string)` | Character code of the first character. An empty string is an error. |
| ASin | Numeric | `Number ASin(Number number)` | Arc sine in radians; IND (NaN) outside [-1, 1]. |
| ATan | Numeric | `Number ATan(Number number)` | Arc tangent in radians. |
| Cos | Numeric | `Number Cos(Number number)` | Cosine of an angle in radians. |
| Exp | Numeric | `Number Exp(Number x)` | e raised to the power x. |
| Float64 | Numeric | `Number Float64(AnyType value)` | Converts to a double. Strings are parsed; empty strings, containers and arrays are errors. |
| Int64 | Numeric | `Number {Signed 64-bit Integer} Int64(AnyType value)` | Converts to a signed 64-bit integer (bigint). Doubles truncate toward zero; out of range is an error. |
| Log | Numeric | `Number Log(Number number)` | Natural logarithm. Zero gives -INF and negatives give IND, as in C. |
| Log10 | Numeric | `Number Log10(Number number)` | Base-10 logarithm. Zero gives -INF and negatives give IND. |
| Max | Numeric | `Number Max(Number number1, Number number2, etc.) \| Max(Array array, [Out] [String/Number] indexOrOffset)` | Largest number. With an array, optionally writes the index string (to a String) or offset (to a Number). |
| Min | Numeric | `Number Min(Number number1, Number number2, etc.) \| Min(Array array, [Out] [String/Number] indexOrOffset)` | Smallest number. With an array, optionally writes the index string (to a String) or offset (to a Number). |
| Pow | Numeric | `Number Pow(Number base, Number exponent)` | base raised to exponent (a double). |
| Random | Numeric | `Number Random(Number low, Number high, [Number seed])` | Uniform number in [low, high). A seed restarts a repeatable sequence; seed 0 seeds from the clock. Unseeded calls use env.random when given. |
| Round | Numeric | `Number Round(Number number, Number option = 0)` | 0 toward zero (default), 1 away from zero, 2 toward +INF, 3 toward -INF, 4 nearest with ties to even. |
| Sin | Numeric | `Number Sin(Number number)` | Sine of an angle in radians. |
| Sqrt | Numeric | `Number Sqrt(Number number)` | Square root; negative numbers give IND (NaN). |
| Tan | Numeric | `Number Tan(Number number)` | Tangent of an angle in radians. |
| UInt64 | Numeric | `Number {Unsigned 64-bit Integer} UInt64(Any Type value)` | Converts to an unsigned 64-bit integer (bigint). Negative or too large values are an error. |
| Val | Numeric | `Number Val(String string, [Out] [Boolean isValid])` | Parses decimal, exponent, hex (0x), binary (0b), INF and NAN. Returns 0 and isValid=False when invalid. |
| AllOf | Other | `Boolean AllOf(Boolean parameter1, Boolean parameter2, Boolean paramete3, etc.)` | Logical AND with short-circuit: stops at the first False. |
| AnyOf | Other | `Boolean AnyOf(Boolean parameter1, Boolean parameter2, Boolean parameter3, etc.)` | Logical OR with short-circuit: stops at the first True. |
| CheckLimits | Other | `String CheckLimits(Number value, Number high, Number low, String comparisonType, Boolean doNotCopyToResults = True, Number nominal = 0, String thresholdType = "")` | Returns "Passed" or "Failed" with Numeric Limit Test semantics (14-digit comparisons; single-limit types use low). LOG always passes. EQT uses nominal with PERCENTAGE, PPM or DELTA thresholds taken from low/high. doNotCopyToResults sets DontCopyToResults on limit properties the comparison does not use. |
| ConvertColor | Other | `Number ConvertColor(Number color)` | Swaps the red and blue bytes: 0x00BBGGRR <-> 0x00RRGGBB. |
| CurrentUserHasPrivilege | Other | `Boolean CurrentUserHasPrivilege(String privilegeName)` | Asks the users service (env.currentUserHasPrivilege, Task 52). "*" asks whether anyone is logged in. |
| Enum | Other | `Enum(String enumType, [String/Number value])` | An enumeration of the named type (env.enumValues). A string picks the enumerator; a number must be a defined value. Without a value, the first enumerator. |
| Evaluate | Other | `PropertyObject Evaluate(String string)` | Parses and evaluates the string as an expression in the same context. |
| FindFile | Other | `Boolean FindFile(String fileToFind, Boolean useCurSeqFileDir = True, [String PathToFile], Number promptFlag = 1, Number searchFlag = 1, [Out] [Boolean canceled], Boolean isCommand = False)` | Searches the search directories through env.findFile. Writes the full path (or "") to PathToFile; canceled is always False (no prompt). |
| GetEngine | Other | `Engine GetEngine()` | A reference to the engine object (env.getEngine). |
| #NoValidation | Other | `#NoValidation(Expression expr)` | Written #NoValidation. Turns off edit-time checking for its argument, or for the rest of the expression when used without parentheses. At run time it returns its argument. |
| OutputMessage | Other | `OutputMessage(String message, String category = "", Number severity = 0, [Number textColor], [String icon])` | Sends a message to the Output pane (env.outputMessage). Severity 0 Information, 1 Warning, 2 Error. Returns 0. |
| RGB | Other | `Number RGB(Number redComponent, Number greenComponent, Number blueComponent)` | Little-endian colour 0x00BBGGRR. Components are 0 to 255. |
| TargetName | Other | `String TargetName(PropertyObject propertyObject, String stepIdOrName, Boolean isExpression = False, Boolean includeStepGroup = False, Number/String stepGroup = -1, Number/String stepGroupToOmit = -1)` | Display name of a Goto target: the step name, optionally prefixed with its step group ("Main: Step"). Uses env.targetName when the host provides it; otherwise searches the tree. |
| CommentOf | Property | `String CommentOf(PropertyObject propertyObject)` | The property's comment, or "". |
| FindStep | Property | `Step FindStep(PropertyObject propertyObject, String uniqueStepId)` | Searches a Sequence or SequenceFile for the step whose TS.Id matches; returns the step or Nothing. |
| NameOf | Property | `String NameOf(PropertyObject propertyObject)` | The property's name; for array elements such as steps and sequences, the element name. |
| PropertyExists | Property | `Boolean PropertyExists(String propertyName)` | True when the lookup string (for example "Locals.x" or "Step.Result.Error.Code") resolves in the current context. |
| TypeOf | Property | `String TypeOf(PropertyObject propertyObject, [Out] [String typeDisplayName], [Out] [PropertyValueTypes propertyValueType], [Out] [Boolean isArray], [Out] [String namedType])` | Type name: the named type if any, else Number, String, Boolean, Object Reference or Container; arrays report their element type with isArray=True. propertyValueType uses PropValType codes (Container 0, String 1, Boolean 2, Number 3, Reference 5, Array 6, Enum 7). |
| CheckStrLimit | String | `String CheckStrLimit(String stringA, String stringB, String comparisonType, Number maxChars = -1)` | Returns "Passed" or "Failed". Types: LOG, IgnoreCase, CaseSensitive, RegularExpressionIgnoreCase, RegularExpressionCaseSensitive (whole-string match). maxChars limits the characters compared. |
| Chr | String | `String Chr(Number number)` | One-character string with the given character code. |
| DelocalizeExpression | String | `String DelocalizeExpression(String localizedExpressionString, Number decimalPointOption = 1)` | Localized decimal points become periods; with a comma decimal point, semicolon separators become commas. String constants are untouched. |
| Find | String | `Number Find(String string, String stringToSearchFor, Number indexToSearchFrom = 0, Boolean ignoreCase = False, Boolean searchInReverse = False)` | Zero-based index of the substring, or -1. In reverse the start index counts from the last character; the result is still counted from the start. |
| FindPattern | String | `Number FindPattern(String string, String stringPatternToSearchFor, [Number indexToSearchFrom = 0], [Boolean ignoreCase = False], [Out] [Number patternLength])` | Start index of the first regular-expression match, or -1; patternLength receives the match length (0 when not found). |
| Left | String | `String Left(String string, Number numberOfCharacters)` | The first n characters, or the whole string when n is larger. |
| Len | String | `Number Len(String string)` | Number of characters. |
| LocalizedDecimalPoint | String | `String LocalizedDecimalPoint(Number decimalPointOption = 1)` | Options 1 and 2 ask the host (env.decimalPoint, default "."); 3 is "."; 4 is ",". |
| LocalizeExpression | String | `String LocalizeExpression(String expressionString, Number decimalPointOption = 1)` | Decimal points in numbers become the localized character; with a comma decimal point, comma separators become semicolons. Field dots and strings are untouched. |
| MatchPattern | String | `Boolean MatchPattern(String string, String stringPatternToMatchFor, [Boolean ignoreCase = False], [Out] [Array of String subPatterns])` | True when the whole string matches the regular expression. subPatterns receives the capture groups (1..n). |
| Mid | String | `String Mid(String string, Number startIndex, [Number numberOfCharacters])` | Substring from a zero-based start; without a count, to the end. |
| Replace | String | `Number Replace(String string, Number startIndex, Number numCharsToReplace, String replacementString)` | Replaces characters at an index. Updates the string property passed as the first argument; returns 0. |
| ResStr | String | `String ResStr(String category, String tag, [String defaultString], [Out] [Boolean found])` | Reads a string resource through env.resStr (Task 53). Also callable as GetResourceString(). Also: GetResourceString. |
| Right | String | `String Right(String string, Number numberOfCharacters)` | The last n characters, or the whole string when n is larger. |
| SearchAndReplace | String | `String SearchAndReplace(String string, String searchString, String replacementString, Number startIndex = 0, Boolean ignoreCase = False, Number maxReplacements = -1, Boolean searchInReverse = False, [Out] [Number numReplacements])` | Replaces substrings (all by default) and returns the result; a string property passed first is updated too. |
| SearchPatternAndReplace | String | `String SearchPatternAndReplace(String string, String searchPattern, String replacementString, [Number startIndex = 0], [Boolean ignoreCase = False], [Number maxReplacements = -1], [Out] [Number numReplacements])` | Regular-expression replace from startIndex; $1, $& and friends work in the replacement. |
| Split | String | `Array Split(String string, String/Array delimiters)` | A string delimiter list splits on each of its characters; an array splits on each of its strings. Empty tokens are kept. |
| Str | String | `String Str(AnyType value, [String formatString], Number decimalPointOption = 1, Boolean useValueFormatIfDefined = False, [String separator])` | printf-style formatting; default "%$.13g" for numbers ($ drops trailing zeros, %b is binary, %s needs a string). Booleans give True/False; arrays concatenate their elements with the separator (default ""). useValueFormatIfDefined is accepted; per-property numeric formats are not modelled yet. |
| StrComp | String | `Number StrComp(String stringA, String stringB, Number compareOption = 0, Number maxChars = -1)` | Returns -1, 0 or 1. compareOption 0 is case-sensitive, 1 ignores case; maxChars limits the comparison. |
| ToLower | String | `String ToLower(String string, Number startIndex = 0, Number numCharacters = -1, Boolean reverse = False)` | Lowercases all or part of the string; in reverse the start index counts from the end. |
| ToUpper | String | `String ToUpper(String string, Number startIndex = 0, Number numCharacters = -1, Boolean reverse = False)` | Uppercases all or part of the string; in reverse the start index counts from the end. |
| Trim | String | `String Trim(String untrimmedString, [String charsToTrim])` | Removes leading and trailing whitespace, or the given characters. |
| TrimEnd | String | `String TrimEnd(String untrimmedString, [String charsToTrim])` | Removes trailing whitespace, or the given characters. |
| TrimStart | String | `String TrimStart(String untrimmedString, [String charsToTrim])` | Removes leading whitespace, or the given characters. |
| SwitchConnect | Switching | `SwitchConnect(String device, String connectRoutes, Number multiConnectMode = 1, Number lifetime = 4, Boolean waitForDebounce = True)` | Connects routes on a virtual switch device. Returns 0. |
| SwitchConnectDisconnect | Switching | `SwitchConnectDisconnect(String device, String connectRoutes, String disconnectRoutes, Number multiConnectMode = 1, Number operationOrder = 1, Number lifetime = 4, Boolean waitForDebounce = True)` | Disconnects then connects (operationOrder 1, default) or connects then disconnects (2). Returns 0. |
| SwitchDisconnect | Switching | `SwitchDisconnect(String device, String disconnectRoutes, Boolean waitForDebounce = True)` | Disconnects routes. Returns 0. |
| SwitchDisconnectAll | Switching | `SwitchDisconnectAll(String device, Boolean waitForDebounce = True)` | Disconnects every route on the device, whatever its reference count. Returns 0. |
| SwitchFindRoute | Switching | `String SwitchFindRoute(String device, String channel1, String channel2, Boolean raiseError = True, [Out] [Number capability])` | Route string between two channels. capability is 1 (path available) when a route comes back, else 3. With raiseError, no route is an error. |
| Date | Time | `String Date(Boolean longFormat = False, [Out] [Number year], [Out] [Number month], [Out] [Number monthDay], [Out] [Number weekDay], [Number timeStampInSeconds], [Boolean baseTimeIsInitTime])` | Current (or given) date: "12/14/2026", or "Monday, December 14, 2026" in long format. weekDay is 1 (Sunday) to 7. A timestamp counts from engine start unless baseTimeIsInitTime is False (then from 1970 UTC). |
| Seconds | Time | `Number Seconds(Boolean returnSecondsSinceStartup = True)` | Seconds since the engine started (default), or since midnight 1 January 1970 UTC when passed False. |
| Time | Time | `String Time(Boolean force24HourFormat = False, [Out] [Number hours], [Out] [Number minutes], [Out] [Number seconds], [Out] [Number milliseconds], [Number timeStampInSeconds], [Boolean baseTimeIsInitTime])` | Current (or given) time: "9:05:07 AM", or "09:05:07" when forced to 24-hour format. |

## Host hooks (ExprEnv)

Functions that reach outside the property tree call hooks on `ExprEnv`; a missing hook is a run-time error naming the function:
`CurrentUserHasPrivilege` (currentUserHasPrivilege), `ResStr` (resStr), `FindFile` (findFile), `GetEngine` (getEngine),
`OutputMessage` (outputMessage), `Switch*` (switching), `Enum` and `Enums.*` (enumValues). `TargetName` uses `targetName` when given.
Clocks and random numbers use `now`, `engineStartTime` and `random` when given, else the system clock and `Math.random`.

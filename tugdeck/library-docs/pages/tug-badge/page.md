<!-- census: sha256:48382c5509981549efd36950f9a59e2dafa5e4a599a915f0d85c9baa00aac031 -->
<!-- Worked example of a page source; the showcase pilot replaces these words. -->
TugBadge is a small pill that labels a thing with a short word or number: a status, a role, a count. It is a label and never a control: the one thing it does besides being read is copy its own text.

## Props

- `emphasis`: How loudly the badge reads against its surface, from `filled` (loudest) through `tinted` and `outlined` to `ghost`.
- `role`: Which colour domain the badge draws from; `inherit` takes the colour of the surrounding text instead.
- `size`: The badge's text size, from `2xs` in dense rows to `2xl`.
- `layout`: `single` for one line, or `label-top` for a small caption above the content.
- `label`: The caption a `label-top` badge shows above its content.
- `copyText`: The text a right-click Copy puts on the clipboard.

#!/bin/zsh
cd -- "${0:A:h}" || exit 1
/usr/bin/caffeinate -i /usr/bin/python3 -B collect.py
result=$?
read -r "?按回车关闭窗口"
exit $result
